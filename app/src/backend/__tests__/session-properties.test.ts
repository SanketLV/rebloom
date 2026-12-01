// late-anonymous-sign-in plan, task 8: random interleavings of scans, email sign-ins, sign-outs,
// refreshes and late answers, checked after every step against a small reference model.
//
// The model: every sign-in request (email verify, anonymous sign-up, stash restore) is a start, in
// the order its request reaches the server (`ensureScanSession` decides late whether it starts at
// all, so starts are observed, not predicted). A sign-out counts as a start that signs out. A
// sign-in that answers OK is stored only if nothing started after it; a failure changes nothing;
// a refresh never changes the account. Kept out of the generator (covered by example tests in
// session.test.ts): offline answers (supabase-js retries them on timers) and a refused stash
// restore (supabase-js may then remove the stored session: the plan's known limit).

import * as fc from 'fast-check';
import { AppState } from 'react-native';

import { FakeAuthServer, type HeldAnswer } from '@/testing/fakeAuthServer';
import { fakeLocalStorage } from '@/testing/fakeLocalStorage';

import {
  ensureScanSession,
  onSessionChange,
  resetSessionForTests,
  setSessionFromAuth,
  signOut,
  type SessionEvent,
} from '../session';
import { getSupabase, SESSION_STORAGE_KEY } from '../supabase';

type Kind = 'verify' | 'signup' | 'user' | 'refresh';
type Held = { kind: Kind; userId: string; start: number | null; release: (ok: boolean) => void };

type Op =
  | { t: 'scan' }
  | { t: 'email'; user: 'u-a' | 'u-b' }
  | { t: 'signOut' }
  | { t: 'refresh' }
  | { t: 'release'; pick: number; ok: boolean };

const op: fc.Arbitrary<Op> = fc.oneof(
  fc.constant<Op>({ t: 'scan' }),
  fc.constantFrom<Op>({ t: 'email', user: 'u-a' }, { t: 'email', user: 'u-b' }),
  fc.constant<Op>({ t: 'signOut' }),
  fc.constant<Op>({ t: 'refresh' }),
  fc.record({ t: fc.constant('release' as const), pick: fc.nat(), ok: fc.boolean() }),
);

const flush = async () => {
  for (let i = 0; i < 200; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 200; i += 1) await Promise.resolve();
};
const settle = async () => {
  for (let i = 0; i < 3; i += 1) await flush();
};

const emailOf = (id: string) => `${id}@example.com`;
const storedUserId = (): string | null =>
  JSON.parse(fakeLocalStorage.getItem(SESSION_STORAGE_KEY) ?? 'null')?.user?.id ?? null;
const tokenUser = (authorization: string | null) =>
  JSON.parse(Buffer.from((authorization ?? '').replace(/^Bearer\s+/i, '').split('.')[1], 'base64url').toString())
    .sub as string;

async function run(ops: Op[]) {
  resetSessionForTests();
  fakeLocalStorage.clear();
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const server = new FakeAuthServer();

  // The model.
  let starts = 0;
  let latest = 0;
  let expected: string | null = null;

  const held: Held[] = [];
  const verifyUsers: string[] = [];
  let anonCount = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const kind: Kind | null =
      url.pathname === '/auth/v1/verify'
        ? 'verify'
        : url.pathname === '/auth/v1/signup'
          ? 'signup'
          : url.pathname === '/auth/v1/user' && method === 'GET'
            ? 'user'
            : url.pathname === '/auth/v1/token'
              ? 'refresh'
              : null;
    if (!kind) return server.fetch(input, init);

    let userId: string;
    let answer: HeldAnswer = {};
    if (kind === 'verify') {
      userId = verifyUsers.shift()!;
      answer = { session: { userId, email: emailOf(userId) } };
    } else if (kind === 'signup') {
      userId = `anon-${(anonCount += 1)}`;
      answer = { session: { userId } };
    } else if (kind === 'user') {
      userId = tokenUser(new Headers(init?.headers).get('Authorization'));
    } else {
      const token = String(JSON.parse(String(init?.body)).refresh_token);
      userId = token.replace(/^refresh-/, '');
      answer = { session: userId.startsWith('anon-') ? { userId, anonymous: true } : { userId, email: emailOf(userId) } };
    }
    // A sign-in request is a start, in the order it arrives.
    const start = kind === 'refresh' ? null : (latest = starts += 1);
    const ok = await new Promise<boolean>((release) => held.push({ kind, userId, start, release }));
    const handle = server.holdNext(kind, ok ? answer : { ...answer, mode: 'rejected' });
    handle.release();
    if (ok && start !== null && start === latest) expected = userId;
    return server.fetch(input, init);
  }) as typeof fetch;

  const events: SessionEvent[] = [];
  onSessionChange((event) => events.push(event));
  const trace: string[] = [];

  const check = () => {
    const where = `after ${trace.join(' → ')}`;
    expect({ stored: storedUserId(), where }).toEqual({ stored: expected, where });
    const last = [...events].reverse().find((e) => e.type !== 'refreshed');
    const heard = last?.type === 'signed_in' ? last.user.id : null;
    expect({ heard, where }).toEqual({ heard: expected, where });
    let signedIn: string | null = null;
    for (const event of events) {
      if (event.type === 'signed_out') signedIn = null;
      if (event.type !== 'signed_in') continue;
      expect({ switchedWithoutSignOut: signedIn !== null && signedIn !== event.user.id, where }).toEqual({
        switchedWithoutSignOut: false,
        where,
      });
      signedIn = event.user.id;
    }
  };

  for (const step of ops) {
    switch (step.t) {
      case 'scan':
        trace.push('scan');
        void ensureScanSession();
        break;
      case 'email': {
        trace.push(`email(${step.user})`);
        verifyUsers.push(step.user);
        const client = getSupabase()!;
        void setSessionFromAuth(client.auth.verifyOtp({ email: emailOf(step.user), token: '1', type: 'email' }));
        break;
      }
      case 'signOut':
        trace.push('signOut');
        expect((await signOut()).ok).toBe(true);
        latest = starts += 1;
        expected = null;
        break;
      case 'refresh':
        if (storedUserId() === null) continue;
        trace.push('refresh');
        void getSupabase()!.auth.refreshSession();
        break;
      case 'release': {
        if (held.length === 0) continue;
        const [request] = held.splice(step.pick % held.length, 1);
        trace.push(`release(${request.kind}:${request.userId}:${step.ok ? 'ok' : 'fail'})`);
        request.release(step.ok);
        break;
      }
    }
    await settle();
    check();
  }

  // Answer whatever is still waiting, oldest first, and check the end state too.
  while (held.length > 0) {
    const request = held.shift()!;
    trace.push(`release(${request.kind}:${request.userId}:ok)`);
    request.release(true);
    await settle();
    check();
  }
}

beforeEach(() => {
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
});

afterEach(() => {
  resetSessionForTests();
});

test('whatever the order of sign-ins, sign-outs, refreshes and answers, the newest start decides the account', async () => {
  await fc.assert(fc.asyncProperty(fc.array(op, { maxLength: 20 }), run), { numRuns: 200 });
}, 240_000);
