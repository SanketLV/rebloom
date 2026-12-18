// The only module that reads or changes the Supabase session. Sign-in screens (accounts spec)
// hand their results to setSessionFromAuth; everything else reads through here. Nothing here
// touches plants, scans or photos on the phone.

import {
  isAuthApiError,
  isAuthSessionMissingError,
  type AuthChangeEvent,
  type AuthError,
  type Session,
  type Subscription,
  type SupabaseClient,
} from '@supabase/supabase-js';

import { TimeoutError, withTimeout } from '@/lib/async';

import { getBackendConfig } from './config';
import { toBackendError, type BackendError } from './errors';
import {
  blockSessionWrites,
  getSupabase,
  resetSupabaseForTests,
  SESSION_STORAGE_KEY,
  setSessionWriteGate,
} from './supabase';

export type Result<T> = { ok: true; value: T } | { ok: false; error: BackendError };

/**
 * `provider`: how this sign-in was made ('email', 'google', 'apple', 'anonymous'), not the first
 * method used. `isAnonymous`: the invisible account a scan makes (kindwise-diagnosis spec); the
 * account screens treat it as signed out.
 */
export type SessionUser = {
  id: string;
  email: string | null;
  provider: string | null;
  isAnonymous: boolean;
};

export type SessionEvent =
  | { type: 'signed_in'; user: SessionUser }
  | { type: 'refreshed'; user: SessionUser }
  | { type: 'signed_out'; reason: 'user' | 'session_expired' | 'switched_account' };

type SessionListener = (event: SessionEvent) => void;

/** What every supabase-js sign-in method returns (verifyOtp, exchangeCodeForSession, …). */
type AuthResult = { data: { session: Session | null } | null; error: unknown };

// supabase-js retries a refresh for up to ~30 s while offline; never make a caller wait that long.
export const SESSION_TIMEOUT_MS = 10_000;

const listeners = new Set<SessionListener>();
let subscription: Subscription | null = null;
// Who is signed in, as far as we know: a user id, null (signed out), undefined (not known yet).
let currentUserId: string | null | undefined;
// The user listeners last heard `signed_in` for. A session restored at start-up isn't announced.
let announcedUserId: string | null = null;
// Set only while signOut() runs, to tell a sign-out the user asked for from one the server forced.
let signingOut = false;

// How many sign-ins have begun. A sign-in that answers late only counts if none did in between.
let signInSequence = 0;
// After signOut(), the phone stays signed out until a sign-in goes through setSessionFromAuth.
// signOut clears storage itself, so supabase-js's own guards don't see it, and supabase-js can still
// bring the old session back (a refresh that was in flight, an event queued while it started):
// such a session is removed again and never announced.
let blockedUntilSignIn = false;

function setBlocked(blocked: boolean) {
  blockedUntilSignIn = blocked;
  blockSessionWrites(blocked);
}

// app_metadata.provider is the first method this account ever used; the identity signed in with
// most recently is the one used this time. Falls back when identities are missing or undated.
function signInMethod(session: Session): string | null {
  let latest: { provider: string; at: number } | null = null;
  for (const identity of session.user.identities ?? []) {
    const at = Date.parse(identity.last_sign_in_at ?? '');
    if (typeof identity.provider !== 'string' || Number.isNaN(at)) continue;
    if (!latest || at > latest.at) latest = { provider: identity.provider, at };
  }
  if (latest) return latest.provider;
  const provider = session.user.app_metadata?.provider;
  return typeof provider === 'string' ? provider : null;
}

function toUser(session: Session): SessionUser {
  const isAnonymous = session.user.is_anonymous === true;
  return {
    id: session.user.id,
    email: session.user.email || null,
    provider: isAnonymous ? 'anonymous' : signInMethod(session),
    isAnonymous,
  };
}

// Listeners run inside supabase-js's event handling and inside sign-in calls: one that throws must
// not fail the sign-in or keep the others from hearing the event.
function emit(event: SessionEvent) {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.error('[session] a listener threw', error);
    }
  }
}

function noteSignedIn(user: SessionUser) {
  if (currentUserId && currentUserId !== user.id) {
    // Another account signed in without a sign-out first: end the previous one for listeners.
    currentUserId = null;
    announcedUserId = null;
    emit({ type: 'signed_out', reason: 'switched_account' });
  }
  currentUserId = user.id;
  if (announcedUserId === user.id) return;
  announcedUserId = user.id;
  emit({ type: 'signed_in', user });
}

function noteSignedOut() {
  if (currentUserId === null) return;
  currentUserId = null;
  announcedUserId = null;
  emit({ type: 'signed_out', reason: signingOut ? 'user' : 'session_expired' });
}

function handleAuthChange(event: AuthChangeEvent, session: Session | null) {
  // TEMP debug for CI (remove before merge).
  if (process.env.REBLOOM_DEBUG_AUTH) {
    const testName = (globalThis as { expect?: { getState?: () => { currentTestName?: string } } }).expect?.getState?.().currentTestName;
    if (testName?.includes('offline start with an expired token')) {
      console.log('[auth-debug]', event, session?.user.id ?? null, session?.refresh_token ?? null, JSON.stringify({ currentUserId, blockedUntilSignIn, stored: signedInUserId(), t: Date.now() }), new Error().stack?.split('\n').slice(2, 9).join(' | '));
    }
  }
  if (blockedUntilSignIn && event !== 'SIGNED_OUT') {
    if (session && hasStoredSession()) removeSessionKeys();
    return;
  }
  if (event === 'SIGNED_OUT') return noteSignedOut();
  if (event === 'INITIAL_SESSION') {
    // No session here can also mean the refresh at start-up failed (offline) with the session
    // still stored: that account is still the current one.
    if (currentUserId === undefined) currentUserId = session?.user.id ?? signedInUserId();
    return;
  }
  if (!session) return;
  const user = toUser(session);
  if (currentUserId === undefined) {
    // supabase-js restoring the stored session as the client starts: not a new sign-in. Only the
    // stored account can be restored; anything else is a sign-in that answered late.
    if (user.id !== signedInUserId()) return;
    currentUserId = user.id;
    if (event === 'TOKEN_REFRESHED') emit({ type: 'refreshed', user });
    return;
  }
  // Another account: a sign-in, which setSessionFromAuth announces once it has stored it, or one
  // that a newer sign-in overtook (its SIGNED_IN, or TOKEN_REFRESHED when it restored an expired
  // stash). Never a reason to switch accounts here.
  if (currentUserId !== user.id) return;
  if (event === 'TOKEN_REFRESHED') emit({ type: 'refreshed', user });
}

/**
 * The write gate for supabase-js's own session saves: only the account already on the phone
 * (a token refresh). A new account is stored by setSessionFromAuth, and only if no newer sign-in
 * or sign-out came first; a save that answered late is refused here, before it reaches storage.
 */
function acceptsSessionWrite(value: string): boolean {
  const id = sessionUserId(value);
  if (id === null) return false;
  const current = currentUserId === undefined ? signedInUserId() : currentUserId;
  return id === current;
}

/** The client with our auth listener attached, or null when the backend isn't configured. */
function client(): SupabaseClient | null {
  const supabase = getSupabase();
  if (supabase && !subscription) {
    setSessionWriteGate(acceptsSessionWrite);
    // Never call other auth methods inside this callback (supabase-js holds a lock while it runs).
    subscription = supabase.auth.onAuthStateChange(handleAuthChange).data.subscription;
  }
  return supabase;
}

/**
 * The stored session, or null. Makes a request only when the stored token has expired, and
 * answers within SESSION_TIMEOUT_MS (`offline`, session kept) if that refresh can't get through.
 */
export async function getSession(): Promise<Result<Session | null>> {
  const supabase = client();
  if (!supabase) return { ok: false, error: 'not_configured' };
  if (blockedUntilSignIn) {
    if (hasStoredSession()) removeSessionKeys();
    return { ok: true, value: null };
  }
  // Nothing stored: no session, without waiting on supabase-js (which may still be retrying a
  // refresh it started before a sign-out).
  if (!hasStoredSession()) {
    if (currentUserId === undefined) currentUserId = null;
    return { ok: true, value: null };
  }
  let response: Awaited<ReturnType<SupabaseClient['auth']['getSession']>>;
  try {
    response = await withTimeout(supabase.auth.getSession(), SESSION_TIMEOUT_MS);
  } catch (error) {
    return { ok: false, error: error instanceof TimeoutError ? 'offline' : toBackendError(error) };
  }
  const { data, error } = response;
  // A signOut landed while supabase-js was working: the answer is "signed out", whatever it says.
  if (blockedUntilSignIn) return { ok: true, value: null };
  if (error) {
    if (!hasStoredSession()) return { ok: true, value: null };
    return { ok: false, error: toBackendError(error) };
  }
  if (data.session && currentUserId === undefined) currentUserId = data.session.user.id;
  if (!data.session && currentUserId === undefined) currentUserId = null;
  return { ok: true, value: data.session };
}

export async function getCurrentUser(): Promise<Result<SessionUser | null>> {
  const result = await getSession();
  if (!result.ok) return result;
  return { ok: true, value: result.value ? toUser(result.value) : null };
}

/** Called on sign-in, refresh, sign-out and expiry. Returns an unsubscribe function. */
export function onSessionChange(listener: SessionListener): () => void {
  client();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The one place every sign-in method's result goes, so all of them behave the same. Pass the call
 * itself (`setSessionFromAuth(supabase.auth.verifyOtp(...))`), never its awaited result: what is
 * newer than what is decided by when this is called. Storing the
 * winner can fail (storage full); that becomes `unknown` here and nothing is announced.
 *
 * A sign-in that answers late only lands if no newer sign-in and no sign-out came in between
 * (late-anonymous-sign-in spec: sign-out wins). Only the winner is stored, here: supabase-js's own
 * save of a new account is refused by the write gate, so an overtaken sign-in never reaches
 * storage, and nothing is announced that isn't stored.
 */
export function setSessionFromAuth(
  pending: Promise<AuthResult>,
): Promise<Result<SessionUser>> {
  const run = commitSignIn(pending);
  holdScans(run);
  return run;
}

export const SIGN_IN_JOIN_LIMIT_MS = 60_000;
const joinable = new Map<string, { run: Promise<Result<SessionUser>>; generation: number }>();

/**
 * Asking again for a sign-in that is still answering waits for it instead of starting another,
 * which would overtake it. `start` must begin its sign-in at once. Forgotten when it answers,
 * ignored once anything newer starts (or a sign-out), and dropped after SIGN_IN_JOIN_LIMIT_MS so
 * a request that never answers can't hold its key until the app restarts.
 */
export function joinSignIn(
  key: string,
  start: () => Promise<Result<SessionUser>>,
): Promise<Result<SessionUser>> {
  const pending = joinable.get(key);
  if (pending && pending.generation === signInSequence) return pending.run;
  const run = start();
  const attempt = { run, generation: signInSequence };
  joinable.set(key, attempt);
  const forget = () => {
    clearTimeout(timer);
    if (joinable.get(key) === attempt) joinable.delete(key);
  };
  const timer = setTimeout(forget, SIGN_IN_JOIN_LIMIT_MS);
  void run.finally(forget).catch(() => {});
  return run;
}

// Sign-ins the user started (email code, later Google/Apple) that haven't answered yet, each with
// the timer that stops holding scans back for it.
const userSignIns = new Map<Promise<Result<SessionUser>>, ReturnType<typeof setTimeout>>();

/**
 * For a sign-in the user started: scans wait for it instead of starting one that would overtake
 * it, but only as long as the user waits (SESSION_TIMEOUT_MS from when they last asked, then
 * "offline"). A request that never comes back must not block scanning until the app restarts.
 */
export function holdScans(run: Promise<Result<SessionUser>>): void {
  const forget = () => {
    clearTimeout(userSignIns.get(run));
    userSignIns.delete(run);
  };
  clearTimeout(userSignIns.get(run));
  userSignIns.set(run, setTimeout(forget, SESSION_TIMEOUT_MS));
  void run.finally(forget).catch(() => {});
}

async function commitSignIn(
  pending: Promise<AuthResult>,
): Promise<Result<SessionUser>> {
  if (!client()) {
    pending.catch(() => {});
    return { ok: false, error: 'not_configured' };
  }
  const generation = ++signInSequence;
  let result: AuthResult;
  try {
    result = await pending;
  } catch (error) {
    return { ok: false, error: toBackendError(error) };
  }
  if (result.error) return { ok: false, error: toBackendError(result.error) };
  const session = result.data?.session;
  if (!session) return { ok: false, error: 'unknown' };
  // Superseded: a newer sign-in, or a sign-out, came while this one was answering late.
  if (generation !== signInSequence) {
    keepRotatedStash(session);
    return { ok: false, error: 'unknown' };
  }
  // ponytail: two overlapping sign-ins to the same account both pass the gate as refreshes, so the
  // older one's tokens may be the ones left stored. Same user either way; fine unless that matters.
  // Taken now, not when the sign-in began: the anonymous account may have refreshed meanwhile,
  // and only its latest tokens can still be restored at the next sign-out.
  stashAnonymousSession();
  try {
    globalThis.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    return { ok: false, error: 'unknown' };
  }
  setBlocked(false);
  const user = toUser(session);
  noteSignedIn(user);
  return { ok: true, value: user };
}

/**
 * Who this phone is signed in as, taken from the stored session alone (no network): the id, or
 * null when nothing is stored or the stored blob has no user in it.
 */
export function signedInUserId(): string | null {
  try {
    return sessionUserId(globalThis.localStorage.getItem(SESSION_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** The user id in a stored session blob (or the `-user` key's `{ user }`), or null. */
function sessionUserId(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const id = (parsed as { user?: { id?: unknown } } | null)?.user?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

function hasStoredSession(): boolean {
  try {
    return globalThis.localStorage.getItem(SESSION_STORAGE_KEY) !== null;
  } catch {
    return true; // can't tell: let supabase-js decide (its errors map to a code)
  }
}

type StoredSession = { access_token: string; refresh_token?: string; expires_at?: number };

function storedSession(): StoredSession | null {
  try {
    const raw = globalThis.localStorage.getItem(SESSION_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<StoredSession>) : null;
    return parsed && typeof parsed.access_token === 'string' ? (parsed as StoredSession) : null;
  } catch {
    return null;
  }
}

/**
 * Removes every key supabase-js keeps under our storage key (the session, `-user`, PKCE
 * verifiers, whose layout changes between versions), the session itself last. Returns false only
 * if the session itself is still stored.
 */
function removeSessionKeys(): boolean {
  const storage = globalThis.localStorage;
  const keys: string[] = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key !== SESSION_STORAGE_KEY && key.startsWith(`${SESSION_STORAGE_KEY}-`)) {
        keys.push(key);
      }
    }
  } catch {
    keys.push(`${SESSION_STORAGE_KEY}-code-verifier`, `${SESSION_STORAGE_KEY}-user`);
  }
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      // A side key left behind holds no session; keep going.
    }
  }
  try {
    storage.removeItem(SESSION_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

const isBadJwt = (error: AuthError) =>
  isAuthApiError(error) && (error.code === 'bad_jwt' || error.status === 401);

const serverSessionGone = (error: AuthError) =>
  isAuthSessionMissingError(error) ||
  (isAuthApiError(error) && (error.code === 'user_not_found' || error.status === 404));

/**
 * A fresh access token for the logout call, straight from the token endpoint so supabase-js's
 * state isn't touched. `null` value: the server no longer knows this refresh token (nothing to end).
 */
async function freshAccessToken(refreshToken: string | undefined): Promise<Result<string | null>> {
  const config = getBackendConfig();
  if (!config.configured || !refreshToken) return { ok: true, value: null };
  const response = await globalThis.fetch(
    `${config.url.replace(/\/+$/, '')}/auth/v1/token?grant_type=refresh_token`,
    {
      method: 'POST',
      headers: { apikey: config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    },
  );
  if (response.status === 429) return { ok: false, error: 'rate_limited' };
  if (response.status >= 500) return { ok: false, error: 'unknown' };
  if (!response.ok) return { ok: true, value: null };
  const body = (await response.json()) as { access_token?: unknown };
  return typeof body.access_token === 'string'
    ? { ok: true, value: body.access_token }
    : { ok: false, error: 'unknown' };
}

/** Tells the server to end this session only. The phone is already signed out. */
async function endServerSession(
  supabase: SupabaseClient,
  stored: StoredSession,
): Promise<Result<null>> {
  const done: Result<null> = { ok: true, value: null };
  const expired =
    typeof stored.expires_at === 'number' && stored.expires_at * 1000 <= Date.now() + 30_000;
  let token: string | null = stored.access_token;
  if (expired) {
    const fresh = await freshAccessToken(stored.refresh_token);
    if (!fresh.ok) return fresh;
    if (!fresh.value) return done;
    token = fresh.value;
  }
  let { error } = await supabase.auth.admin.signOut(token, 'local');
  if (error && isBadJwt(error) && !expired) {
    const fresh = await freshAccessToken(stored.refresh_token);
    if (!fresh.ok) return fresh;
    if (!fresh.value) return done;
    ({ error } = await supabase.auth.admin.signOut(fresh.value, 'local'));
  }
  if (!error || serverSessionGone(error)) return done;
  return { ok: false, error: toBackendError(error) };
}

/**
 * Signs this phone out at once, even offline: the stored session is removed here, not by
 * supabase-js (which refreshes an expired token first and, offline, keeps the session). Then the
 * server is told to end this session only, within SESSION_TIMEOUT_MS, refreshing an expired access
 * token once to do it; if it can't be told the result says so, but the phone is signed out either
 * way. Plants, scans and photos are untouched.
 */
export async function signOut(): Promise<Result<null>> {
  const supabase = client();
  if (!supabase) return { ok: false, error: 'not_configured' };
  const stored = storedSession();
  const wasSignedIn = stored !== null || typeof currentUserId === 'string';

  setBlocked(true);
  if (!removeSessionKeys()) {
    // The session is still on the phone: say so, and don't tell listeners it's gone.
    setBlocked(false);
    return { ok: false, error: 'unknown' };
  }
  // Sign-out wins: a sign-in that began before it and answers later is dropped.
  signInSequence += 1;
  signingOut = true;
  if (wasSignedIn) noteSignedOut();
  else currentUserId = null;
  signingOut = false;

  if (!stored) return { ok: true, value: null };
  let result: Result<null>;
  try {
    result = await withTimeout(endServerSession(supabase, stored), SESSION_TIMEOUT_MS);
  } catch (error) {
    result = {
      ok: false,
      error: error instanceof TimeoutError ? 'offline' : toBackendError(error),
    };
  }
  // A refresh supabase-js had in flight may have saved the session again meanwhile (its event,
  // when it comes, is ignored): remove it before returning, so a restart can't restore it.
  if (blockedUntilSignIn && hasStoredSession()) removeSessionKeys();
  return result;
}

// ---- anonymous scanning (kindwise-diagnosis spec, plan "App: session") ----

/**
 * Where the anonymous session waits while someone is signed in with email, so signing out goes
 * back to it (and its used free scans) instead of making a new anonymous account. Not under the
 * `rebloom-auth-` prefix: signOut removes every key there.
 */
export const ANON_STASH_KEY = 'rebloom-anon-session';

// Called as a sign-in commits, just before its session replaces the stored one: if that session is
// anonymous, keep its latest tokens aside. Never throws (a lost stash costs a new anonymous account).
function stashAnonymousSession() {
  try {
    const raw = globalThis.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { user?: { is_anonymous?: unknown } } | null;
    if (parsed?.user?.is_anonymous === true) globalThis.localStorage.setItem(ANON_STASH_KEY, raw);
  } catch {
    // nothing to stash
  }
}

// A restore of the stash that a newer sign-in overtook may still have refreshed it: the server
// rotated its refresh token, so the stash must hold the new tokens or the anonymous account (and
// its free scans) is lost at the next restore. Never throws.
function keepRotatedStash(session: Session) {
  try {
    if (session.user?.is_anonymous !== true) return;
    if (sessionUserId(globalThis.localStorage.getItem(ANON_STASH_KEY)) !== session.user.id) return;
    globalThis.localStorage.setItem(ANON_STASH_KEY, JSON.stringify(session));
  } catch {
    // the old tokens stay; the next restore may then fail and make a new anonymous account
  }
}

function readStash(): { access_token: string; refresh_token: string } | null {
  try {
    const parsed = JSON.parse(globalThis.localStorage.getItem(ANON_STASH_KEY) ?? 'null') as Partial<StoredSession> | null;
    return parsed && typeof parsed.access_token === 'string' && typeof parsed.refresh_token === 'string'
      ? { access_token: parsed.access_token, refresh_token: parsed.refresh_token }
      : null;
  } catch {
    return null;
  }
}

function dropStash() {
  try {
    globalThis.localStorage.removeItem(ANON_STASH_KEY);
  } catch {
    // left behind: the next restore fails and drops it again
  }
}

// Errors that mean "try again later", not "this stash is dead".
const isTransient = (error: BackendError) =>
  error === 'offline' || error === 'rate_limited' || error === 'unknown';

async function timed(pending: Promise<Result<SessionUser>>): Promise<Result<SessionUser>> {
  try {
    return await withTimeout(pending, SESSION_TIMEOUT_MS);
  } catch (error) {
    return { ok: false, error: error instanceof TimeoutError ? 'offline' : toBackendError(error) };
  }
}

// `at`: signInSequence as of this attempt's own latest sign-in. Once anything newer starts (the
// user's sign-in, a sign-out, another attempt's), it is overtaken and a new scan doesn't wait on it.
type ScanAttempt = { run: Promise<Result<SessionUser>>; at: number };
let ensuring: ScanAttempt | null = null;

// A scan's own sign-in (restore or anonymous sign-up). A retry waits for the one in flight: on a
// network slower than the limit, a new one each time would mean none ever lands. Each kind has its
// own key: an attempt that wants a sign-up must not be handed another attempt's restore.
function scanSignIn(
  attempt: ScanAttempt,
  kind: 'restore' | 'sign-up',
  start: () => Promise<AuthResult>,
) {
  const run = joinSignIn(`scan ${kind}`, () => commitSignIn(start()));
  attempt.at = signInSequence;
  return timed(run);
}

/**
 * The account to scan with, or null when a scan may start its own sign-in now. If the user's own
 * sign-in is still answering, waits for it (at most SESSION_TIMEOUT_MS, then `offline`): a sign-in
 * begun by a scan would be the newest and overtake it. Returns with nothing pending, so the caller
 * starts its sign-in in the same turn.
 */
async function accountForScan(): Promise<Result<SessionUser | null>> {
  for (;;) {
    const current = await getCurrentUser();
    if (!current.ok || current.value || userSignIns.size === 0) return current;
    try {
      await withTimeout(Promise.allSettled([...userSignIns.keys()]), SESSION_TIMEOUT_MS);
    } catch {
      return { ok: false, error: 'offline' };
    }
  }
}

/**
 * A session to send a scan with: the current one; else the anonymous one kept aside at an email
 * sign-in; else a new anonymous account. Only called when a scan is sent (or My Plants finishes
 * pending scans), never at app start. Calls at the same time share one attempt, so two scans don't
 * make two accounts, and a scan never overtakes a sign-in the user started. A newer sign-in (even a
 * wrong code) or a sign-out ends the sharing: the overtaken attempt can't store its session, so the
 * next scan starts its own, which can leave an unused anonymous account on the server.
 */
export function ensureScanSession(): Promise<Result<SessionUser>> {
  if (ensuring && ensuring.at === signInSequence) return ensuring.run;
  const attempt = { at: signInSequence } as ScanAttempt;
  attempt.run = (async () => {
    const supabase = client();
    if (!supabase) return { ok: false, error: 'not_configured' } as const;
    const current = await accountForScan();
    if (!current.ok || current.value) return current as Result<SessionUser>;

    const stash = readStash();
    if (stash) {
      const restored = await scanSignIn(attempt, 'restore', () => supabase.auth.setSession(stash));
      if (restored.ok) {
        dropStash();
        return restored;
      }
      if (isTransient(restored.error)) return restored;
      dropStash();
      // The restore can take a while: someone may have signed in, or begun to, meanwhile.
      const now = await accountForScan();
      if (!now.ok || now.value) return now as Result<SessionUser>;
    }
    return scanSignIn(attempt, 'sign-up', () => supabase.auth.signInAnonymously());
  })().finally(() => {
    if (ensuring === attempt) ensuring = null;
  });
  ensuring = attempt;
  return attempt.run;
}

/** Tests only. */
export function resetSessionForTests(): void {
  ensuring = null;
  userSignIns.clear();
  joinable.clear();
  subscription?.unsubscribe();
  subscription = null;
  listeners.clear();
  currentUserId = undefined;
  announcedUserId = null;
  signingOut = false;
  signInSequence = 0;
  setBlocked(false);
  resetSupabaseForTests();
}
