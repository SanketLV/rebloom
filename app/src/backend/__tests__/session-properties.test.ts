// late-anonymous-sign-in plan, task 8: random interleavings of scans, email sign-ins, sign-outs,
// refreshes and late answers, checked after every step against a small reference model.
//
// The model: every sign-in request (email verify, anonymous sign-up, stash restore) is a start, in
// the order its request reaches the server (`ensureScanSession` decides late whether it starts at
// all, so starts are observed, not predicted). A sign-out counts as a start that signs out. A
// sign-in that answers OK is stored only if nothing started after it; a failure changes nothing;
// a refresh never changes the account. Kept out of the generator (covered by example tests in
// session.test.ts): offline answers (supabase-js retries them on timers) and a refused stash
// restore (supabase-js's _getUser then removes the stored session: plan, "Known limits").
// Also checked: a scan never starts a sign-in while the user's own email sign-in is answering
// (code review round 1, #1). Every `/token` request here is a refresh of the current account:
// no time passes, so a stash never expires and its restore goes through `GET /user`. A test that
// advances the clock must count an expired-stash restore (`/token`) as a start.

import * as fc from 'fast-check';
import { AppState } from 'react-native';

import { FakeAuthServer, fakeSession, type HeldAnswer } from '@/testing/fakeAuthServer';
import { fakeLocalStorage } from '@/testing/fakeLocalStorage';

import {
  ANON_STASH_KEY,
  ensureScanSession,
  getCurrentUser,
  onSessionChange,
  resetSessionForTests,
  setSessionFromAuth,
  signOut,
  type SessionEvent,
} from '../session';
import { getSupabase, SESSION_STORAGE_KEY } from '../supabase';

// How often the runs reach the cases that matter; asserted after the property.
const reached = { restores: 0, overlappingEmails: 0, scansWaited: 0 };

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

async function run(ops: Op[], startStashed: boolean) {
  resetSessionForTests();
  fakeLocalStorage.clear();
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const server = new FakeAuthServer();
  // Half the runs start where a guest signed in with email and then out: an anonymous account is
  // stashed, so the first scan restores it (reached rarely from a blank start).
  if (startStashed) {
    fakeLocalStorage.setItem(ANON_STASH_KEY, JSON.stringify(fakeSession({ userId: 'anon-0', anonymous: true })));
  }

  // The model.
  let starts = 0;
  let latest = 0;
  let expected: string | null = null;

  const held: Held[] = [];
  const verifyUsers: string[] = [];
  let anonCount = 0;
  let pendingEmails = 0;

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
    if (kind === 'signup' || kind === 'user') {
      // A scan's sign-in never starts while an email sign-in is still answering.
      expect({ scanStartedOverEmail: pendingEmails > 0 }).toEqual({ scanStartedOverEmail: false });
      if (kind === 'user') reached.restores += 1;
    }
    if (kind === 'verify' && pendingEmails > 1) reached.overlappingEmails += 1;
    // A sign-in request is a start, in the order it arrives.
    const start = kind === 'refresh' ? null : (latest = starts += 1);
    const answeredOk = await new Promise<boolean>((release) => held.push({ kind, userId, start, release }));
    // A refused stash restore is a known limit (plan, "Known limits": session_not_found on an
    // overtaken restore): kept out here, pinned by an example test in session.test.ts.
    const ok = answeredOk || kind === 'user';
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
      case 'email': {
        trace.push(`email(${step.user})`);
        verifyUsers.push(step.user);
        const client = getSupabase()!;
        pendingEmails += 1;
        void setSessionFromAuth(
          client.auth.verifyOtp({ email: emailOf(step.user), token: '1', type: 'email' }),
        ).finally(() => (pendingEmails -= 1));
        break;
      }
      case 'scan': {
        trace.push('scan');
        if (pendingEmails > 0) reached.scansWaited += 1;
        void ensureScanSession();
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
  await fc.assert(fc.asyncProperty(fc.array(op, { maxLength: 20 }), fc.boolean(), run), { numRuns: 200 });
  // The runs must actually reach the races, not only the easy orders.
  expect(reached.restores).toBeGreaterThanOrEqual(5);
  expect(reached.overlappingEmails).toBeGreaterThanOrEqual(5);
  expect(reached.scansWaited).toBeGreaterThanOrEqual(5);
}, 240_000);

// Swarm finding 1: started with an expired token, whatever the network does meanwhile, the account
// ends up refreshed, saved and heard, and a sign-out is announced.
type NetOp = { t: 'read' } | { t: 'offline' } | { t: 'online' } | { t: 'wait'; s: number };

const netOp: fc.Arbitrary<NetOp> = fc.oneof(
  fc.constant<NetOp>({ t: 'read' }),
  fc.constant<NetOp>({ t: 'offline' }),
  fc.constant<NetOp>({ t: 'online' }),
  fc.record({ t: fc.constant('wait' as const), s: fc.integer({ min: 1, max: 60 }) }),
);

test('whatever the network does after a start with an expired token, the session is saved and heard', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await fc.assert(
    fc.asyncProperty(fc.boolean(), fc.array(netOp, { maxLength: 8 }), async (startOffline, ops) => {
      jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
      const pass = async (ms: number) => {
        for (let t = 0; t <= ms; t += 1000) {
          await jest.advanceTimersByTimeAsync(t === 0 ? 0 : 1000);
          await new Promise((resolve) => setImmediate(resolve));
        }
      };
      resetSessionForTests();
      fakeLocalStorage.clear();
      process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
      const server = new FakeAuthServer();
      globalThis.fetch = server.fetch as unknown as typeof fetch;
      const account = { userId: 'u-a', email: emailOf('u-a') };
      fakeLocalStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(fakeSession({ ...account, expiresIn: -60, refreshToken: 'r1' })));
      server.sessionOptions = { ...account, refreshToken: 'r2' };
      server.next.refresh = startOffline ? 'offline' : 'ok';

      const events: SessionEvent[] = [];
      onSessionChange((event) => events.push(event));
      for (const step of ops) {
        if (step.t === 'read') void getCurrentUser();
        if (step.t === 'offline') server.next.refresh = 'offline';
        if (step.t === 'online') server.next.refresh = 'ok';
        await pass(step.t === 'wait' ? step.s * 1000 : 0);
        expect(storedUserId()).toBe('u-a');
      }

      server.next.refresh = 'ok';
      await pass(70_000);
      const read = getCurrentUser();
      await pass(1000);
      expect(await read).toMatchObject({ ok: true, value: { id: 'u-a' } });
      expect(JSON.parse(fakeLocalStorage.getItem(SESSION_STORAGE_KEY)!).refresh_token).toBe('r2');
      expect((await signOut()).ok).toBe(true);
      expect(events.at(-1)).toEqual({ type: 'signed_out', reason: 'user' });
      jest.useRealTimers();
    }),
    { numRuns: 200 },
  );
}, 240_000);
