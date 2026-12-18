import { readFileSync } from 'fs';
import { join } from 'path';
import { AppState } from 'react-native';

import { FakeAuthServer, fakeSession } from '@/testing/fakeAuthServer';
import { fakeLocalStorage } from '@/testing/fakeLocalStorage';
import { fakeFs } from '@/testing/fileSystemFake';

import {
  ANON_STASH_KEY,
  ensureScanSession,
  getCurrentUser,
  getSession,
  onSessionChange,
  resetSessionForTests,
  SESSION_TIMEOUT_MS,
  setSessionFromAuth,
  SIGN_IN_JOIN_LIMIT_MS,
  signOut,
  type SessionEvent,
} from '../session';
import { verifyEmailCode } from '../auth';
import { getSupabase, SESSION_STORAGE_KEY as STORAGE_KEY } from '../supabase';

let server: FakeAuthServer;

function storeSession(options: Parameters<typeof fakeSession>[0] = {}) {
  fakeLocalStorage.setItem(STORAGE_KEY, JSON.stringify(fakeSession(options)));
}

async function signInWithCode() {
  const client = getSupabase()!;
  return setSessionFromAuth(
    client.auth.verifyOtp({ email: 'sam@example.com', token: '123456', type: 'email' }),
  );
}

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  server = new FakeAuthServer();
  globalThis.fetch = server.fetch as unknown as typeof fetch;
});

afterEach(() => {
  resetSessionForTests();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('overlapping sign-ins', () => {
  // CodeRabbit: A's sign-in answering late (beyond our timeout) mustn't flip the account back
  // after B signed in. A sign-out in between drops it too (late-anonymous-sign-in spec, R9).
  test('a newer sign-in supersedes an older one that answers late', async () => {
    let releaseOld: (result: unknown) => void = () => {};
    const oldAuth = new Promise((resolve) => (releaseOld = resolve));
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    const stale = setSessionFromAuth(oldAuth as Parameters<typeof setSessionFromAuth>[0]);
    const fresh = await setSessionFromAuth(
      Promise.resolve({
        data: { session: fakeSession({ userId: 'u-2', email: 'kim@example.com' }) },
        error: null,
      }) as Parameters<typeof setSessionFromAuth>[0],
    );
    expect(fresh).toMatchObject({ ok: true, value: { id: 'u-2' } });

    releaseOld({
      data: { session: fakeSession({ userId: 'u-1', email: 'sam@example.com' }) },
      error: null,
    });
    expect(await stale).toEqual({ ok: false, error: 'unknown' });
    const ins = events.filter((event) => event.type === 'signed_in');
    expect(ins).toHaveLength(1);
    expect(ins[0]).toMatchObject({ user: { id: 'u-2' } });
    expect(events).not.toContainEqual(expect.objectContaining({ type: 'signed_out', reason: 'switched_account' }));
  });
});

describe('reading the session', () => {
  test('opening the app with a stored session announces nothing (it is not a new sign-in)', async () => {
    storeSession({ userId: 'u-7' });
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    await getCurrentUser();
    await Promise.resolve();

    expect(events).toEqual([]);
  });

  test('opening the app with nothing stored announces nothing', async () => {
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    await getSession();
    await Promise.resolve();

    expect(events).toEqual([]);
  });

  test('nothing stored → null, without a request', async () => {
    expect(await getSession()).toEqual({ ok: true, value: null });
    expect(await getCurrentUser()).toEqual({ ok: true, value: null });
    expect(server.fetch).not.toHaveBeenCalled();
  });

  test('a stored session survives a restart and is read without a request', async () => {
    storeSession({ userId: 'u-1', email: 'sam@example.com', provider: 'google' });

    const user = await getCurrentUser();

    expect(user).toEqual({ ok: true, value: { id: 'u-1', email: 'sam@example.com', provider: 'google', isAnonymous: false } });
    expect(server.fetch).not.toHaveBeenCalled();
  });

  // app_metadata.provider is the first method ever used; the account screen shows this sign-in's.
  test('provider is the identity signed in with most recently', async () => {
    storeSession({
      provider: 'email',
      identities: [
        { provider: 'email', last_sign_in_at: '2026-11-01T10:00:00Z' },
        { provider: 'google', last_sign_in_at: '2026-11-05T10:00:00Z' },
        { provider: 'apple', last_sign_in_at: null },
      ],
    });
    expect(await getCurrentUser()).toMatchObject({ ok: true, value: { provider: 'google', isAnonymous: false } });
  });

  test('without identities, provider falls back to app_metadata.provider', async () => {
    storeSession({ provider: 'google', identities: [] });
    expect(await getCurrentUser()).toMatchObject({ ok: true, value: { provider: 'google', isAnonymous: false } });
  });

  test('identities with unreadable dates fall back to app_metadata.provider', async () => {
    storeSession({ provider: 'email', identities: [{ provider: 'google', last_sign_in_at: 'soon' }] });
    expect(await getCurrentUser()).toMatchObject({ ok: true, value: { provider: 'email', isAnonymous: false } });
  });

  test('backend not configured → not_configured everywhere', async () => {
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    expect(await getSession()).toEqual({ ok: false, error: 'not_configured' });
    expect(await getCurrentUser()).toEqual({ ok: false, error: 'not_configured' });
    expect(await signOut()).toEqual({ ok: false, error: 'not_configured' });
    expect(await setSessionFromAuth(Promise.resolve({ data: { session: null }, error: null }))).toEqual({
      ok: false,
      error: 'not_configured',
    });
    const unsubscribe = onSessionChange(jest.fn());
    expect(typeof unsubscribe).toBe('function');
    unsubscribe();
  });
});

describe('setSessionFromAuth', () => {
  test('a sign-in result is stored, and listeners hear signed_in once', async () => {
    server.sessionOptions = { userId: 'u-2', email: 'kim@example.com', provider: 'email' };
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    const result = await signInWithCode();

    expect(result).toEqual({ ok: true, value: { id: 'u-2', email: 'kim@example.com', provider: 'email', isAnonymous: false } });
    expect(JSON.parse(fakeLocalStorage.getItem(STORAGE_KEY)!).user.id).toBe('u-2');
    await Promise.resolve();
    expect(events.filter((e) => e.type === 'signed_in')).toEqual([
      { type: 'signed_in', user: { id: 'u-2', email: 'kim@example.com', provider: 'email', isAnonymous: false } },
    ]);
  });

  test('a failed sign-in maps the error and stores nothing', async () => {
    server.next.verify = 'rate_limited';
    expect(await signInWithCode()).toEqual({ ok: false, error: 'rate_limited' });
    server.next.verify = 'offline';
    expect(await signInWithCode()).toEqual({ ok: false, error: 'offline' });
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  test('a result with no session and no error is unknown', async () => {
    expect(await setSessionFromAuth(Promise.resolve({ data: { session: null }, error: null }))).toEqual({
      ok: false,
      error: 'unknown',
    });
  });

  test('unsubscribing stops the calls', async () => {
    const listener = jest.fn();
    const unsubscribe = onSessionChange(listener);
    unsubscribe();

    await signInWithCode();
    await Promise.resolve();

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('signOut', () => {
  test('clears the session, and listeners hear signed_out (user)', async () => {
    await signInWithCode();
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    expect(await signOut()).toEqual({ ok: true, value: null });

    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(events).toEqual([{ type: 'signed_out', reason: 'user' }]);
    expect(await getCurrentUser()).toEqual({ ok: true, value: null });
  });

  test('offline: the phone is signed out anyway, and the result says offline', async () => {
    await signInWithCode();
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    server.next.logout = 'offline';

    expect(await signOut()).toEqual({ ok: false, error: 'offline' });

    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(await getCurrentUser()).toEqual({ ok: true, value: null });
    expect(events).toEqual([{ type: 'signed_out', reason: 'user' }]);
  });

  test('a server error on logout still signs the phone out', async () => {
    await signInWithCode();
    server.next.logout = 'server_error';

    expect(await signOut()).toEqual({ ok: false, error: 'unknown' });
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  test('never touches plants, scans or photos on the phone', async () => {
    const photo = 'file:///document/photos/scan-1.jpg';
    fakeFs.put(photo);
    await signInWithCode();

    await signOut();

    expect(fakeFs.uris()).toEqual([photo]);
    for (const file of ['session.ts', 'supabase.ts', 'config.ts', 'errors.ts']) {
      const source = readFileSync(join(__dirname, '..', file), 'utf8');
      expect(source).not.toMatch(/from '@\/(storage|photos|scan|plants)/);
      expect(source).not.toMatch(/['"]expo-file-system['"]|['"]expo-sqlite['"]/);
    }
  });
});

describe('when the server ends the session', () => {
  test('a refresh the server rejects → signed out with session_expired, heard once', async () => {
    storeSession({ userId: 'u-3', expiresIn: -60 });
    server.next.refresh = 'rejected';
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    // supabase-js refreshes as the client starts, removes the session when the server says no,
    // and then reports "no session" rather than an error.
    const result = await getSession();
    await getSession();

    expect(result).toEqual({ ok: true, value: null });
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(events).toEqual([{ type: 'signed_out', reason: 'session_expired' }]);
  });

  test('offline: answers within 10 s with offline, and keeps the session (offline is not expiry)', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    storeSession({ userId: 'u-4', expiresIn: -60 });
    server.next.refresh = 'offline';
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    const pending = getSession();
    await jest.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS);

    expect(await pending).toEqual({ ok: false, error: 'offline' });
    expect(JSON.parse(fakeLocalStorage.getItem(STORAGE_KEY)!).user.id).toBe('u-4');
    expect(events).toEqual([]);
    expect(server.callsTo('/auth/v1/token?grant_type=refresh_token')).toBeGreaterThan(1);
  });

  test('a 429 on the refresh of an expired token signs the phone out (supabase-js behaviour)', async () => {
    // supabase-js only keeps the session for network failures and 5xx; any other refresh error
    // with an expired access token removes it. Reported as session_expired.
    storeSession({ userId: 'u-5', expiresIn: -60 });
    server.next.refresh = 'rate_limited';
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    expect(await getSession()).toEqual({ ok: true, value: null });
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(events).toEqual([{ type: 'signed_out', reason: 'session_expired' }]);
  });

  test('a successful refresh keeps the user signed in and reports refreshed', async () => {
    storeSession({ userId: 'u-6', expiresIn: -60 });
    server.sessionOptions = { userId: 'u-6' };
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    const result = await getCurrentUser();

    expect(result).toMatchObject({ ok: true, value: { id: 'u-6' } });
    expect(server.callsTo('/auth/v1/token?grant_type=refresh_token')).toBe(1);
    expect(events.map((e) => e.type)).toEqual(['refreshed']);
  });
});

describe('break-test fixes', () => {
  // Finding 1: supabase-js refreshes before signing out, so offline with an expired token it used
  // to wait ~40 s and leave the session stored.
  test('signOut offline with an expired token signs the phone out within 10 s', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    storeSession({ userId: 'u-9', expiresIn: -60 });
    server.next.refresh = 'offline';
    server.next.logout = 'offline';
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    let result: unknown = 'pending';
    void signOut().then((r) => (result = r));
    await jest.advanceTimersByTimeAsync(0);

    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(events).toEqual([{ type: 'signed_out', reason: 'user' }]);
    await jest.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS);
    expect(result).toEqual({ ok: false, error: 'offline' });
    expect(await getCurrentUser()).toEqual({ ok: true, value: null });
  });

  test('signOut removes the PKCE verifier too, and asks the server to end only this session', async () => {
    await signInWithCode();
    fakeLocalStorage.setItem(`${STORAGE_KEY}-code-verifier`, 'verifier');

    expect(await signOut()).toEqual({ ok: true, value: null });

    expect(fakeLocalStorage.getItem(`${STORAGE_KEY}-code-verifier`)).toBeNull();
    const logout = server.fetch.mock.calls.find(([url]) => String(url).includes('/auth/v1/logout'));
    expect(String(logout?.[0])).toContain('scope=local');
  });

  // Finding 3: a listener that throws used to make sign-in throw and starve later listeners.
  test('a listener that throws neither breaks sign-in nor stops the other listeners', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
    const later = jest.fn();
    onSessionChange(() => {
      throw new Error('listener bug');
    });
    onSessionChange(later);

    const result = await signInWithCode();

    expect(result).toMatchObject({ ok: true });
    expect(later).toHaveBeenCalledWith(expect.objectContaining({ type: 'signed_in' }));
    expect(logged).toHaveBeenCalled();
  });

  // Finding 4: storage failures used to throw out of the Result-returning functions.
  test("a sign-in whose session can't be stored returns unknown instead of throwing", async () => {
    jest.spyOn(fakeLocalStorage, 'setItem').mockImplementation(() => {
      throw new Error('disk full');
    });
    const client = getSupabase()!;

    const result = await setSessionFromAuth(
      client.auth.verifyOtp({ email: 'sam@example.com', token: '123456', type: 'email' }),
    );

    expect(result).toEqual({ ok: false, error: 'unknown' });
  });

  test("signOut when storage can't be cleared returns unknown and says nothing to listeners", async () => {
    await signInWithCode();
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    jest.spyOn(fakeLocalStorage, 'removeItem').mockImplementation(() => {
      throw new Error('disk error');
    });

    expect(await signOut()).toEqual({ ok: false, error: 'unknown' });
    expect(events).toEqual([]);
  });

  // Finding 6: switching accounts used to announce the new user without signing out the old one.
  test('signing in as someone else first signs out the previous user', async () => {
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    server.sessionOptions = { userId: 'u-a', email: 'a@example.com' };
    await signInWithCode();
    server.sessionOptions = { userId: 'u-b', email: 'b@example.com' };
    await signInWithCode();

    expect(events.map((e) => (e.type === 'signed_out' ? `out:${e.reason}` : `${e.type}:${'user' in e ? e.user.id : ''}`))).toEqual([
      'signed_in:u-a',
      'out:switched_account',
      'signed_in:u-b',
    ]);
  });
});

describe('adversarial review fixes (sign-out)', () => {
  const settle = async () => {
    for (let i = 0; i < 300; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 300; i += 1) await Promise.resolve();
  };
  const tag = (e: SessionEvent) => (e.type === 'signed_out' ? `out:${e.reason}` : e.type);
  const sessionKeys = () => fakeLocalStorage.keys().filter((k) => k.startsWith(STORAGE_KEY));

  // Finding 3: a refresh finishing during signOut could save the session again or announce
  // signed_in (supabase-js's own guard only sees its own removal).
  test.each(Array.from({ length: 41 }, (_, n) => n))(
    'a refresh landing %i microtasks around signOut never signs the phone back in',
    async (hops) => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      storeSession({ userId: 'u-a', expiresIn: -60 });
      server.sessionOptions = { userId: 'u-a' };
      const release = server.hold('refresh');
      const events: SessionEvent[] = [];
      onSessionChange((event) => events.push(event));
      void getSession();
      await settle();

      release();
      for (let i = 0; i < hops; i += 1) await Promise.resolve();
      await signOut();
      await settle();

      expect(sessionKeys()).toEqual([]);
      expect(await getCurrentUser()).toEqual({ ok: true, value: null });
      const afterOut = events.slice(events.findIndex((e) => e.type === 'signed_out') + 1);
      expect(afterOut.map(tag)).not.toContain('signed_in');
    },
  );

  test('signOut in the same tick the client starts: no signed_in afterwards, and the next sign-in is announced', async () => {
    storeSession({ userId: 'u-a' });
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    await signOut();
    await settle();

    expect(events.map(tag)).toEqual(['out:user']);
    expect(sessionKeys()).toEqual([]);

    server.sessionOptions = { userId: 'u-a' };
    await signInWithCode();
    expect(events.map(tag)).toEqual(['out:user', 'signed_in']);
  });

  test('a real sign-in right after signOut is kept (passing the call to setSessionFromAuth)', async () => {
    await signInWithCode();
    await signOut();
    server.sessionOptions = { userId: 'u-b' };
    const client = getSupabase()!;

    const result = await setSessionFromAuth(
      client.auth.verifyOtp({ email: 'b@example.com', token: '123456', type: 'email' }),
    );
    await settle();

    expect(result).toMatchObject({ ok: true, value: { id: 'u-b' } });
    expect(JSON.parse(fakeLocalStorage.getItem(STORAGE_KEY)!).user.id).toBe('u-b');
  });

  // Finding 14: getSession returned unknown when a signOut landed during its own refresh.
  test('getSession during a concurrent signOut answers no session', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await getSession();
    storeSession({ userId: 'u-a', expiresIn: -60 });
    const release = server.hold('refresh');
    const pending = getSession();
    await settle();
    const out = signOut();
    release();

    expect(await pending).toEqual({ ok: true, value: null });
    await out;
    expect(sessionKeys()).toEqual([]);
  });

  // Finding 4: the server's answer to logout was read wrongly in both directions.
  test('the server already ended the session → ok', async () => {
    await signInWithCode();
    server.next.logout = 'session_gone';
    expect(await signOut()).toEqual({ ok: true, value: null });
  });

  test('expired access token: refreshes once, then ends the session on the server', async () => {
    storeSession({ userId: 'u-a', expiresIn: -60 });
    server.sessionOptions = { userId: 'u-a' };

    expect(await signOut()).toEqual({ ok: true, value: null });
    expect(server.callsTo('/auth/v1/token?grant_type=refresh_token')).toBeGreaterThanOrEqual(1);
    const logout = server.fetch.mock.calls.find(([url]) => String(url).includes('/auth/v1/logout'));
    expect(String(logout?.[0])).toContain('scope=local');
    expect(sessionKeys()).toEqual([]);
  });

  test('the server says the token is bad: refreshes once and retries the logout', async () => {
    await signInWithCode();
    server.next.logout = 'bad_jwt';
    const logoutCalls = () => server.callsTo('/auth/v1/logout');

    const result = await signOut();

    expect(logoutCalls()).toBe(2);
    expect(result).toEqual({ ok: false, error: 'unknown' });
    expect(server.callsTo('/auth/v1/token?grant_type=refresh_token')).toBeGreaterThanOrEqual(1);
    expect(sessionKeys()).toEqual([]);
  });

  test('expired access token and the refresh fails on the network → offline, phone signed out', async () => {
    storeSession({ userId: 'u-a', expiresIn: -60 });
    server.next.refresh = 'offline';
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await signOut()).toEqual({ ok: false, error: 'offline' });
    expect(sessionKeys()).toEqual([]);
  });

  // Finding 11: supabase-js 2.118 keeps PKCE verifiers under per-flow keys.
  test('signOut removes every rebloom-auth key, including per-flow PKCE verifiers', async () => {
    await signInWithCode();
    const client = getSupabase()!;
    await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: 'rebloom://auth/callback', skipBrowserRedirect: true },
    });
    expect(sessionKeys().length).toBeGreaterThan(1);

    await signOut();

    expect(sessionKeys()).toEqual([]);
  });

  // Finding 12: a failure removing a side key was reported as nothing removed.
  test('a side key that cannot be removed does not stop the sign-out', async () => {
    await signInWithCode();
    fakeLocalStorage.setItem(`${STORAGE_KEY}-code-verifier`, 'verifier');
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    const realRemove = fakeLocalStorage.removeItem.bind(fakeLocalStorage);
    jest.spyOn(fakeLocalStorage, 'removeItem').mockImplementation((key: string) => {
      if (key.endsWith('-code-verifier')) throw new Error('disk error');
      realRemove(key);
    });

    expect(await signOut()).toEqual({ ok: true, value: null });
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(events.map(tag)).toEqual(['out:user']);
  });

  // Finding 13: signOut with nobody signed in announced signed_out.
  test('signOut with nobody signed in announces nothing', async () => {
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));

    expect(await signOut()).toEqual({ ok: true, value: null });
    await settle();
    expect(events).toEqual([]);
  });
});

// kindwise-diagnosis: a scan needs a session the server trusts; with none, an anonymous one.
describe('ensureScanSession (anonymous scanning)', () => {
  const ANON = '00000000-0000-4000-8000-0000000000a0';
  const storedUserId = () => JSON.parse(fakeLocalStorage.getItem(STORAGE_KEY) ?? 'null')?.user?.id ?? null;

  async function signInByEmail(userId = 'u-email') {
    server.sessionOptions = { userId, email: 'kim@example.com' };
    const client = getSupabase()!;
    // As auth.ts does it: the call itself, so the session it replaces is still stored.
    return setSessionFromAuth(client.auth.verifyOtp({ email: 'kim@example.com', token: '123456', type: 'email' }));
  }

  test('a fresh install gets one anonymous account, heard as anonymous', async () => {
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    const result = await ensureScanSession();
    expect(result).toEqual({ ok: true, value: { id: ANON, email: null, provider: 'anonymous', isAnonymous: true } });
    expect(storedUserId()).toBe(ANON);
    expect(events).toEqual([{ type: 'signed_in', user: { id: ANON, email: null, provider: 'anonymous', isAnonymous: true } }]);

    expect(await ensureScanSession()).toMatchObject({ ok: true, value: { id: ANON } });
    expect(server.callsTo('/auth/v1/signup')).toBe(1);
  });

  test('two scans at once make one anonymous account', async () => {
    const [a, b] = await Promise.all([ensureScanSession(), ensureScanSession()]);
    expect(a).toEqual(b);
    expect(server.callsTo('/auth/v1/signup')).toBe(1);
  });

  test('an existing email session is used as is', async () => {
    storeSession({ userId: 'u-email' });
    expect(await ensureScanSession()).toMatchObject({ ok: true, value: { id: 'u-email', isAnonymous: false } });
    expect(server.callsTo('/auth/v1/signup')).toBe(0);
  });

  test('offline on first run: offline, nothing stored', async () => {
    server.next.signup = 'offline';
    expect(await ensureScanSession()).toEqual({ ok: false, error: 'offline' });
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  test('email sign-in, then sign-out: the next scan is back on the same anonymous account', async () => {
    await ensureScanSession();
    expect((await signInByEmail()).ok).toBe(true);
    expect(storedUserId()).toBe('u-email');
    expect(JSON.parse(fakeLocalStorage.getItem(ANON_STASH_KEY)!).user.id).toBe(ANON);

    await signOut();
    // signOut clears every rebloom-auth key; the stash lives outside that prefix.
    expect(ANON_STASH_KEY.startsWith(`${STORAGE_KEY}-`)).toBe(false);
    expect(fakeLocalStorage.getItem(ANON_STASH_KEY)).not.toBeNull();

    const restored = await ensureScanSession();
    expect(restored).toMatchObject({ ok: true, value: { id: ANON, isAnonymous: true } });
    expect(storedUserId()).toBe(ANON);
    expect(server.callsTo('/auth/v1/signup')).toBe(1);
    expect(fakeLocalStorage.getItem(ANON_STASH_KEY)).toBeNull();
  });

  test('signing in with email from no session stashes nothing', async () => {
    await signInByEmail();
    expect(fakeLocalStorage.getItem(ANON_STASH_KEY)).toBeNull();
  });

  test('a stash the server no longer accepts → a new anonymous account, stash dropped', async () => {
    storeSession({ userId: 'old-anon', anonymous: true, expiresIn: -60 });
    await signInByEmail();
    await signOut();
    server.next.refresh = 'rejected';
    server.anonymousOptions = { userId: 'new-anon' };
    expect(await ensureScanSession()).toMatchObject({ ok: true, value: { id: 'new-anon' } });
    expect(fakeLocalStorage.getItem(ANON_STASH_KEY)).toBeNull();
  });

  test('restoring the stash offline: offline, the stash is kept for later', async () => {
    storeSession({ userId: 'old-anon', anonymous: true, expiresIn: -60 });
    await signInByEmail();
    await signOut();
    server.next.refresh = 'offline';
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const pending = ensureScanSession();
    await jest.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS);
    expect(await pending).toEqual({ ok: false, error: 'offline' });
    expect(fakeLocalStorage.getItem(ANON_STASH_KEY)).not.toBeNull();
    expect(server.callsTo('/auth/v1/signup')).toBe(0);
  });

  test('an expired stash is refreshed into the same anonymous account', async () => {
    storeSession({ userId: 'old-anon', anonymous: true, expiresIn: -60 });
    await signInByEmail();
    await signOut();
    server.refreshOptions = { userId: 'old-anon', anonymous: true };
    expect(await ensureScanSession()).toMatchObject({ ok: true, value: { id: 'old-anon', isAnonymous: true } });
  });
});

// late-anonymous-sign-in spec: a sign-in that a newer sign-in (or a sign-out) overtook must never
// be stored or announced. These drive the real supabase-js client: it saves a session before the
// call returns, so a test that hands setSessionFromAuth a made-up promise can't see the bug.
describe('late sign-ins (real client)', () => {
  const ANON_ID = '00000000-0000-4000-8000-0000000000a0';
  const EMAIL = 'u-email';
  const emailSession = { userId: EMAIL, email: 'kim@example.com' };
  const storedUserId = () => JSON.parse(fakeLocalStorage.getItem(STORAGE_KEY) ?? 'null')?.user?.id ?? null;
  const stashed = () => JSON.parse(fakeLocalStorage.getItem(ANON_STASH_KEY) ?? 'null');

  const flush = async () => {
    for (let i = 0; i < 300; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 300; i += 1) await Promise.resolve();
  };
  async function until(check: () => boolean) {
    for (let i = 0; i < 20 && !check(); i += 1) await flush();
    if (!check()) throw new Error('the held request never reached the server');
  }

  function signInByEmail() {
    server.sessionOptions = emailSession;
    const client = getSupabase()!;
    return setSessionFromAuth(client.auth.verifyOtp({ email: 'kim@example.com', token: '123456', type: 'email' }));
  }

  function listen() {
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    return events;
  }

  // Stores an anonymous session, signs in with email (which stashes it), signs out: the next scan
  // restores the stash.
  async function stashAnonymous(expiresIn: number) {
    storeSession({ userId: 'old-anon', anonymous: true, expiresIn, refreshToken: 'refresh-old-anon' });
    expect((await signInByEmail()).ok).toBe(true);
    expect((await signOut()).ok).toBe(true);
    expect(stashed()?.user?.id).toBe('old-anon');
  }

  test('the reported bug: an anonymous sign-up the scan gave up on answers after an email sign-in', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const events = listen();
    const signup = server.holdNext('signup');

    const scan = ensureScanSession();
    await jest.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS);
    expect(signup.arrived()).toBe(true);
    expect(await scan).toEqual({ ok: false, error: 'offline' });

    expect(await signInByEmail()).toMatchObject({ ok: true, value: { id: EMAIL } });
    // Wait until supabase-js itself has handled the late answer (its SIGNED_IN for the anonymous
    // account), so the checks below see what it did, not a moment before it.
    let lateAnswerHandled = false;
    const watch = getSupabase()!.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session?.user.id === ANON_ID) lateAnswerHandled = true;
    });
    signup.release();
    for (let i = 0; i < 50 && !lateAnswerHandled; i += 1) {
      await jest.advanceTimersByTimeAsync(0);
      await new Promise((resolve) => setImmediate(resolve));
    }
    watch.data.subscription.unsubscribe();
    expect(lateAnswerHandled).toBe(true);

    expect(storedUserId()).toBe(EMAIL);
    expect(await getCurrentUser()).toMatchObject({ ok: true, value: { id: EMAIL, isAnonymous: false } });
    expect(events).toEqual([{ type: 'signed_in', user: expect.objectContaining({ id: EMAIL }) }]);

    // Long after: still the email account, and only its tokens are ever refreshed.
    await jest.advanceTimersByTimeAsync(2 * 3600 * 1000);
    expect(await getCurrentUser()).toMatchObject({ ok: true, value: { id: EMAIL } });
    const refreshes = server.calls.filter((c) => c.path === '/auth/v1/token?grant_type=refresh_token');
    for (const call of refreshes) expect(call.body).toEqual({ refresh_token: `refresh-${EMAIL}` });
    // The email account's own refreshes are heard; nothing about any other account, no sign-out.
    for (const event of events) expect(event).toMatchObject({ user: { id: EMAIL } });
  });

  test('the late anonymous answer lands before the email answer: email wins, anonymous never announced', async () => {
    const events = listen();
    const signup = server.holdNext('signup');
    const scan = ensureScanSession();
    await until(signup.arrived);
    const verify = server.holdNext('verify', { session: emailSession });
    const email = signInByEmail();
    await until(verify.arrived);

    signup.release();
    expect(await scan).toEqual({ ok: false, error: 'unknown' });
    await flush();
    expect(events.some((e) => e.type === 'signed_in')).toBe(false);

    verify.release();
    expect(await email).toMatchObject({ ok: true, value: { id: EMAIL } });
    expect(storedUserId()).toBe(EMAIL);
    expect(events).toEqual([{ type: 'signed_in', user: expect.objectContaining({ id: EMAIL }) }]);
  });

  test.each(['email first', 'restore first'] as const)(
    'a stash restore (valid token) that answers late, %s: email wins, the stash is kept',
    async (order) => {
      await stashAnonymous(3600);
      const events = listen();
      const user = server.holdNext('user');
      const scan = ensureScanSession();
      await until(user.arrived);
      const verify = server.holdNext('verify', { session: emailSession });
      const email = signInByEmail();
      await until(verify.arrived);

      if (order === 'restore first') {
        user.release();
        expect(await scan).toEqual({ ok: false, error: 'unknown' });
        verify.release();
        expect((await email).ok).toBe(true);
      } else {
        verify.release();
        expect((await email).ok).toBe(true);
        user.release();
        expect(await scan).toEqual({ ok: false, error: 'unknown' });
      }
      await flush();

      expect(storedUserId()).toBe(EMAIL);
      expect(events).toEqual([{ type: 'signed_in', user: expect.objectContaining({ id: EMAIL }) }]);
      expect(stashed()?.user?.id).toBe('old-anon');
    },
  );

  test('a stash restore (expired token) that answers late: no account switch, the stash keeps the rotated tokens', async () => {
    await stashAnonymous(-60);
    const events = listen();
    const refresh = server.holdNext('refresh', {
      session: { userId: 'old-anon', anonymous: true, refreshToken: 'rotated-old-anon' },
    });
    const scan = ensureScanSession();
    await until(refresh.arrived);
    expect((await signInByEmail()).ok).toBe(true);

    refresh.release();
    expect(await scan).toEqual({ ok: false, error: 'unknown' });
    await flush();

    expect(storedUserId()).toBe(EMAIL);
    expect(events).toEqual([{ type: 'signed_in', user: expect.objectContaining({ id: EMAIL }) }]);
    // The server rotated the refresh token: keeping the old one would lose this anonymous account.
    expect(stashed()).toMatchObject({ refresh_token: 'rotated-old-anon', user: { id: 'old-anon' } });
  });

  test('sign-out wins: a verify that answers after a sign-out is neither stored nor announced', async () => {
    const events = listen();
    const verify = server.holdNext('verify', { session: emailSession });
    const email = signInByEmail();
    await until(verify.arrived);
    expect((await signOut()).ok).toBe(true);

    verify.release();
    expect(await email).toEqual({ ok: false, error: 'unknown' });
    await flush();
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(events.some((e) => e.type === 'signed_in')).toBe(false);
    expect(await getCurrentUser()).toEqual({ ok: true, value: null });
  });

  test('sign-out wins: an anonymous sign-up that answers after a sign-out is neither stored nor announced', async () => {
    const events = listen();
    const signup = server.holdNext('signup');
    const scan = ensureScanSession();
    await until(signup.arrived);
    expect((await signOut()).ok).toBe(true);

    signup.release();
    expect(await scan).toEqual({ ok: false, error: 'unknown' });
    await flush();
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(events.some((e) => e.type === 'signed_in')).toBe(false);
  });

  test('a stash restore that fails after an email sign-in: the scan uses the email account, no new anonymous one', async () => {
    await stashAnonymous(-60);
    const events = listen();
    const refresh = server.holdNext('refresh', { mode: 'rejected' });
    const scan = ensureScanSession();
    await until(refresh.arrived);
    expect((await signInByEmail()).ok).toBe(true);

    refresh.release();
    expect(await scan).toMatchObject({ ok: true, value: { id: EMAIL } });
    await flush();
    expect(server.callsTo('/auth/v1/signup')).toBe(0);
    expect(storedUserId()).toBe(EMAIL);
    expect(events).toEqual([{ type: 'signed_in', user: expect.objectContaining({ id: EMAIL }) }]);
  });

  // Code review round 1, #1: a scan nobody tapped (My Plants finishing pending scans on focus)
  // must not start a sign-in while the user's own email sign-in is still answering: it would be
  // the newest and win, and the user's code would be spent for nothing.
  test('a scan while an email sign-in is answering waits for it, then uses that account', async () => {
    const events = listen();
    const verify = server.holdNext('verify', { session: emailSession });
    const email = signInByEmail();
    await until(verify.arrived);

    const scan = ensureScanSession();
    await flush();
    expect(server.callsTo('/auth/v1/signup')).toBe(0);

    verify.release();
    expect(await email).toMatchObject({ ok: true, value: { id: EMAIL } });
    expect(await scan).toMatchObject({ ok: true, value: { id: EMAIL } });
    expect(server.callsTo('/auth/v1/signup')).toBe(0);
    expect(storedUserId()).toBe(EMAIL);
    expect(events).toEqual([{ type: 'signed_in', user: expect.objectContaining({ id: EMAIL }) }]);
  });

  test('a scan whose stash restore fails while an email sign-in is answering: the email sign-in still wins', async () => {
    await stashAnonymous(-60);
    const refresh = server.holdNext('refresh', { mode: 'rejected' });
    const scan = ensureScanSession();
    await until(refresh.arrived);
    const verify = server.holdNext('verify', { session: emailSession });
    const email = signInByEmail();
    await until(verify.arrived);

    refresh.release();
    await flush();
    expect(server.callsTo('/auth/v1/signup')).toBe(0);
    verify.release();
    expect(await email).toMatchObject({ ok: true, value: { id: EMAIL } });
    expect(await scan).toMatchObject({ ok: true, value: { id: EMAIL } });
    expect(storedUserId()).toBe(EMAIL);
  });

  test('a scan waits at most SESSION_TIMEOUT_MS for an email sign-in that never answers: offline, no sign-in', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    const verify = server.holdNext('verify', { session: emailSession });
    void signInByEmail();
    for (let i = 0; i < 20 && !verify.arrived(); i += 1) await jest.advanceTimersByTimeAsync(0);
    const scan = ensureScanSession();
    await jest.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS);
    expect(await scan).toEqual({ ok: false, error: 'offline' });
    expect(server.callsTo('/auth/v1/signup')).toBe(0);

    // Code review round 2, #1: after that, the sign-in no longer holds scans back (the user was
    // already told it failed), or one stuck request would block scanning until a restart.
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const next = ensureScanSession();
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(0);
    expect(await next).toMatchObject({ ok: true, value: { isAnonymous: true } });
    expect(server.callsTo('/auth/v1/signup')).toBe(1);
  });

  // Known limit (plan): a valid-token stash restore that an email sign-in overtook, answered with
  // session_not_found (the anonymous session was revoked): supabase-js's _getUser removes the
  // stored session, whatever its expiry. Pinned so a change in supabase-js shows up here.
  test('known limit: an overtaken restore answered session_not_found removes the email session', async () => {
    await stashAnonymous(3600);
    const events = listen();
    const user = server.holdNext('user', { mode: 'rejected' });
    const restore = ensureScanSession();
    await until(user.arrived);
    expect((await signInByEmail()).ok).toBe(true);

    user.release();
    expect(await restore).toMatchObject({ ok: true, value: { isAnonymous: true } });
    expect(events.map((e) => (e.type === 'signed_out' ? `out:${e.reason}` : e.type))).toEqual([
      'signed_in',
      'out:session_expired',
      'signed_in',
    ]);
  });

  // Code review round 1, #2: the stash is taken when the email sign-in commits, so it holds the
  // anonymous account's latest tokens even if that account refreshed while the code was checked.
  test('the stash holds the tokens the anonymous account had when the email sign-in committed', async () => {
    storeSession({ userId: 'old-anon', anonymous: true, refreshToken: 'refresh-old-anon' });
    const verify = server.holdNext('verify', { session: emailSession });
    const email = signInByEmail();
    await until(verify.arrived);
    // The anonymous account refreshes meanwhile (the gate lets the current account through).
    const storage = (getSupabase()!.auth as unknown as { storage: Storage }).storage;
    storage.setItem(STORAGE_KEY, JSON.stringify(fakeSession({ userId: 'old-anon', anonymous: true, refreshToken: 'rotated' })));
    verify.release();
    expect((await email).ok).toBe(true);
    expect(stashed()).toMatchObject({ refresh_token: 'rotated', user: { id: 'old-anon' } });
  });

  // A new client over the same storage: what the next app start sees.
  async function restartApp() {
    resetSessionForTests();
    return getCurrentUser();
  }

  test('a scan does not wait on an earlier scan whose sign-up an email sign-in has overtaken', async () => {
    const signup = server.holdNext('signup');
    const first = ensureScanSession();
    await until(signup.arrived);
    expect((await signInByEmail()).ok).toBe(true);

    expect(await ensureScanSession()).toMatchObject({ ok: true, value: { id: EMAIL } });
    signup.release();
    expect(await first).toEqual({ ok: false, error: 'unknown' });
  });

  // PR #47 review: the older attempt's sign-up must not join the newer attempt's pending restore.
  test('two overlapping restores of a dead stash: the older scan still gets an anonymous account', async () => {
    await stashAnonymous(3600);
    const firstRestore = server.holdNext('user', { mode: 'rejected' });
    const older = ensureScanSession();
    await until(firstRestore.arrived);
    // A wrong email code signs nobody in, but it overtakes the first restore.
    server.holdNext('verify', { mode: 'rejected' }).release();
    expect((await signInByEmail()).ok).toBe(false);
    const secondRestore = server.holdNext('user', { mode: 'rejected' });
    const newer = ensureScanSession();
    await until(secondRestore.arrived);

    firstRestore.release();
    await flush();
    secondRestore.release();

    expect(await older).toMatchObject({ ok: true, value: { isAnonymous: true } });
    expect(await newer).toMatchObject({ ok: true, value: { isAnonymous: true } });  });

  // PR #51 review: the older attempt's sign-up must not make the newer, overtaken attempt shareable again.
  test('a third scan does not join a restore that an older scan\'s sign-up has overtaken', async () => {
    await stashAnonymous(3600);
    const firstRestore = server.holdNext('user', { mode: 'rejected' });
    const older = ensureScanSession();
    await until(firstRestore.arrived);
    server.holdNext('verify', { mode: 'rejected' }).release();
    expect((await signInByEmail()).ok).toBe(false);
    const secondRestore = server.holdNext('user');
    const newer = ensureScanSession();
    await until(secondRestore.arrived);

    const signup = server.holdNext('signup');
    firstRestore.release();
    await until(signup.arrived);
    const third = ensureScanSession();
    secondRestore.release();
    expect(await newer).toEqual({ ok: false, error: 'unknown' });
    signup.release();

    expect(await older).toMatchObject({ ok: true, value: { isAnonymous: true } });
    expect(await third).toEqual(await older);
    expect(server.callsTo('/auth/v1/signup')).toBe(1);
  });

  test('a restart after a late anonymous answer: the email account', async () => {
    const signup = server.holdNext('signup');
    const scan = ensureScanSession();
    await until(signup.arrived);
    expect((await signInByEmail()).ok).toBe(true);
    signup.release();
    expect(await scan).toEqual({ ok: false, error: 'unknown' });
    expect(await restartApp()).toMatchObject({ ok: true, value: { id: EMAIL } });
    expect(fakeLocalStorage.getItem(`${STORAGE_KEY}-user`)).toBeNull();
  });

  test('a restart after a late stash restore: the email account', async () => {
    await stashAnonymous(-60);
    const refresh = server.holdNext('refresh', { session: { userId: 'old-anon', anonymous: true } });
    const restore = ensureScanSession();
    await until(refresh.arrived);
    expect((await signInByEmail()).ok).toBe(true);
    refresh.release();
    expect(await restore).toEqual({ ok: false, error: 'unknown' });
    expect(await restartApp()).toMatchObject({ ok: true, value: { id: EMAIL } });
  });

  test('a restart after a late answer that a sign-out overtook: signed out', async () => {
    const verify = server.holdNext('verify', { session: emailSession });
    const email = signInByEmail();
    await until(verify.arrived);
    await signOut();
    verify.release();
    await email;
    expect(await restartApp()).toEqual({ ok: true, value: null });
  });

  test('a refresh of the current account while a sign-in is held is saved and heard', async () => {
    storeSession({ userId: EMAIL, email: 'kim@example.com', expiresIn: -60 });
    const events = listen();
    const verify = server.holdNext('verify', { session: { userId: 'u-other', email: 'lee@example.com' } });
    const other = signInByEmail();
    await until(verify.arrived);

    server.refreshOptions = { ...emailSession, refreshToken: 'rotated-email' };
    expect(await getCurrentUser()).toMatchObject({ ok: true, value: { id: EMAIL } });
    expect(JSON.parse(fakeLocalStorage.getItem(STORAGE_KEY)!).refresh_token).toBe('rotated-email');
    expect(events).toContainEqual({ type: 'refreshed', user: expect.objectContaining({ id: EMAIL }) });

    // The held sign-in is still the newest: it wins when it answers.
    verify.release();
    expect(await other).toMatchObject({ ok: true, value: { id: 'u-other' } });
    expect(storedUserId()).toBe('u-other');
  });

  test("supabase-js may save only the current account's session, never another or an unreadable one", async () => {
    storeSession({ userId: EMAIL });
    expect(await getCurrentUser()).toMatchObject({ ok: true, value: { id: EMAIL } });
    const storage = (getSupabase()!.auth as unknown as { storage: Storage }).storage;
    const before = fakeLocalStorage.getItem(STORAGE_KEY);

    expect(() => storage.setItem(STORAGE_KEY, 'not json')).not.toThrow();
    storage.setItem(STORAGE_KEY, JSON.stringify({ access_token: 'x' }));
    storage.setItem(STORAGE_KEY, JSON.stringify(fakeSession({ userId: 'u-stranger' })));
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBe(before);

    const refreshed = JSON.stringify(fakeSession({ userId: EMAIL, refreshToken: 'rotated' }));
    storage.setItem(STORAGE_KEY, refreshed);
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBe(refreshed);
  });

  test('the winning sign-in fails to store: unknown, nothing announced, still signed out', async () => {
    const events = listen();
    const setItem = fakeLocalStorage.setItem.bind(fakeLocalStorage);
    jest.spyOn(fakeLocalStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key === STORAGE_KEY) throw new Error('disk full');
      setItem(key, value);
    });
    expect(await signInByEmail()).toEqual({ ok: false, error: 'unknown' });
    expect(events).toEqual([]);
    expect(fakeLocalStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  // Known limit (plan, "Known limits"): pinned so a change in supabase-js shows up here. A stash
  // restore that was overtaken and whose refresh is then refused, while the current account's
  // access token has also expired: supabase-js's own failure path removes the stored session.
  test('known limit: an overtaken restore whose refresh is refused while the current token has expired', async () => {
    await stashAnonymous(-60);
    const events = listen();
    const refresh = server.holdNext('refresh', { mode: 'rejected' });
    const restore = ensureScanSession();
    await until(refresh.arrived);
    server.sessionOptions = { ...emailSession, expiresIn: -60 };
    const client = getSupabase()!;
    expect(
      (await setSessionFromAuth(client.auth.verifyOtp({ email: 'kim@example.com', token: '1', type: 'email' }))).ok,
    ).toBe(true);

    refresh.release();
    // The email session is gone (signed out as expired); the scan then goes on as a guest.
    expect(await restore).toMatchObject({ ok: true, value: { isAnonymous: true } });
    expect(events.map((e) => (e.type === 'signed_out' ? `out:${e.reason}` : e.type))).toEqual([
      'signed_in',
      'out:session_expired',
      'signed_in',
    ]);
  });
});

// Adversarial swarm findings 1-3 (2026-12-02).
describe('swarm findings', () => {
  const email = { userId: 'u-email', email: 'kim@example.com' };
  const stored = () => JSON.parse(fakeLocalStorage.getItem(STORAGE_KEY) ?? 'null');
  const verify = () => verifyEmailCode('kim@example.com', '123456');

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  // Advances the fake clock in steps, so supabase-js's retry timers and answers all get a turn.
  async function pass(ms: number) {
    for (let t = 0; t <= ms; t += 500) {
      await jest.advanceTimersByTimeAsync(t === 0 ? 0 : 500);
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  test('offline start with an expired token: back online, the refresh is saved and heard, and sign-out is announced', async () => {
    storeSession({ ...email, expiresIn: -60, refreshToken: 'r1' });
    server.next.refresh = 'offline';
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    const first = getCurrentUser();
    await pass(40_000);
    expect(await first).toEqual({ ok: false, error: 'offline' });

    server.next.refresh = 'ok';
    server.sessionOptions = { ...email, refreshToken: 'r2' };
    await pass(70_000);
    const second = getCurrentUser();
    await pass(1_000);
    expect(await second).toMatchObject({ ok: true, value: { id: 'u-email' } });
    expect(stored().refresh_token).toBe('r2');
    // supabase-js tells its listeners a few async steps after it saves the session: on a busy CI
    // runner the save could be seen before the event. Wait a bounded number of turns, so an event
    // that never comes still fails.
    for (let turn = 0; turn < 20 && !events.some((e) => e.type === 'refreshed'); turn += 1) await pass(0);
    expect(events).toContainEqual({ type: 'refreshed', user: expect.objectContaining({ id: 'u-email' }) });

    expect((await signOut()).ok).toBe(true);
    expect(events.at(-1)).toEqual({ type: 'signed_out', reason: 'user' });
  });

  test('the same code again while it is being checked joins that check', async () => {
    const events: SessionEvent[] = [];
    onSessionChange((event) => events.push(event));
    const held = server.holdNext('verify', { session: email, mode: 'ok' });
    server.next.verify = 'rejected'; // a second request would find the code spent
    const first = verify();
    await pass(0);
    const again = verify();
    await pass(0);
    held.release();
    await pass(0);

    expect(await first).toMatchObject({ ok: true, value: { id: 'u-email' } });
    expect(await again).toMatchObject({ ok: true, value: { id: 'u-email' } });
    expect(server.callsTo('/auth/v1/verify')).toBe(1);
    expect(events).toEqual([{ type: 'signed_in', user: expect.objectContaining({ id: 'u-email' }) }]);
  });

  test.each([
    ['it answered', async (release: () => void) => release()],
    ['a sign-out', async () => void (await signOut())],
    ['the join limit', async () => pass(SIGN_IN_JOIN_LIMIT_MS)],
  ])('the same code is checked again after %s', async (_name, end) => {
    server.next.verify = 'rejected';
    const held = server.holdNext('verify');
    void verify();
    await pass(0);
    await end(held.release);
    await pass(0);
    void verify();
    await pass(0);
    expect(server.callsTo('/auth/v1/verify')).toBe(2);
  });

  // The checker's finding: the user is waiting again, so scans must wait again.
  test.each([
    ['after the time limit', SESSION_TIMEOUT_MS, 0],
    ['before it, the scan coming after it', 5_000, 7_000],
  ])('a scan does not overtake a code check joined again %s', async (_name, beforeAgain, beforeScan) => {
    const held = server.holdNext('verify', { session: email });
    void verify();
    await pass(beforeAgain);
    const again = verify();
    await pass(beforeScan);
    const scan = ensureScanSession();
    await pass(0);
    held.release();
    await pass(0);

    expect(await again).toMatchObject({ ok: true, value: { id: 'u-email' } });
    expect(await scan).toMatchObject({ ok: true, value: { id: 'u-email' } });
    expect(server.callsTo('/auth/v1/signup')).toBe(0);
  });

  test('another code is its own check', async () => {
    server.holdNext('verify');
    void verify();
    await pass(0);
    void verifyEmailCode('kim@example.com', '654321');
    await pass(0);
    expect(server.callsTo('/auth/v1/verify')).toBe(2);
  });

  test('scan retries on a slow network wait for the one sign-up in flight, which then lands', async () => {
    const signup = server.holdNext('signup');
    for (let i = 0; i < 3; i += 1) {
      const scan = ensureScanSession();
      await pass(SESSION_TIMEOUT_MS);
      expect(await scan).toEqual({ ok: false, error: 'offline' });
    }
    const last = ensureScanSession();
    await pass(0);
    signup.release();
    await pass(0);
    expect(await last).toMatchObject({ ok: true, value: { isAnonymous: true } });
    expect(server.callsTo('/auth/v1/signup')).toBe(1);
    expect(stored().user.is_anonymous).toBe(true);
  });

  test('scan retries on a slow stash restore wait for it, then drop the stash', async () => {
    fakeLocalStorage.setItem(ANON_STASH_KEY, JSON.stringify(fakeSession({ userId: 'old-anon', anonymous: true, expiresIn: -60 })));
    const refresh = server.holdNext('refresh', { session: { userId: 'old-anon', anonymous: true } });
    const first = ensureScanSession();
    await pass(SESSION_TIMEOUT_MS);
    expect(await first).toEqual({ ok: false, error: 'offline' });
    const second = ensureScanSession();
    await pass(0);
    refresh.release();
    await pass(0);
    expect(await second).toMatchObject({ ok: true, value: { id: 'old-anon' } });
    expect(server.callsTo('/auth/v1/token?grant_type=refresh_token')).toBe(1);
    expect(server.callsTo('/auth/v1/signup')).toBe(0);
    expect(fakeLocalStorage.getItem(ANON_STASH_KEY)).toBeNull();
  });

  test.each([
    ['a sign-out', async () => void (await signOut())],
    ['the join limit', async () => pass(SIGN_IN_JOIN_LIMIT_MS)],
  ])('a scan starts a new sign-up after %s', async (_name, end) => {
    server.holdNext('signup');
    void ensureScanSession();
    await pass(SESSION_TIMEOUT_MS);
    await end();
    const next = ensureScanSession();
    await pass(0);
    expect(await next).toMatchObject({ ok: true, value: { isAnonymous: true } });
    expect(server.callsTo('/auth/v1/signup')).toBe(2);
  });
});
