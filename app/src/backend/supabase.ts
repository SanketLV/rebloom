// The one Supabase client, made on first use and never at import, so an app start that doesn't
// use the backend makes no client, opens no session store and sends nothing.
// Setup follows the Expo SDK 58 "Using Supabase" guide, plus PKCE for browser sign-in.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus, type NativeEventSubscription } from 'react-native';

import { getBackendConfig } from './config';

/**
 * Where the session lives in localStorage. Set explicitly (supabase-js would derive
 * `sb-<ref>-auth-token`) so signOut can clear it without asking supabase-js, which refreshes
 * first. supabase-js also uses `<key>-code-verifier` (PKCE) and `<key>-user`.
 */
export const SESSION_STORAGE_KEY = 'rebloom-auth';

let client: SupabaseClient | null = null;
let sessionWritesBlocked = false;

/**
 * While the user has signed out, supabase-js may not write the session back (a refresh it had in
 * flight would otherwise save it again, after signOut cleared it). PKCE verifiers still go through,
 * so a browser sign-in can start. session.ts lifts this when a sign-in is stored.
 */
export function blockSessionWrites(blocked: boolean): void {
  sessionWritesBlocked = blocked;
}

type SessionWriteGate = (value: string) => boolean;
let sessionWriteGate: SessionWriteGate | null = null;

/**
 * Decides which session saves from supabase-js reach the phone (late-anonymous-sign-in spec):
 * session.ts lets through only the account already signed in, and stores a new account itself.
 */
export function setSessionWriteGate(gate: SessionWriteGate | null): void {
  sessionWriteGate = gate;
}

const isSessionKey = (key: string) =>
  key === SESSION_STORAGE_KEY || key === `${SESSION_STORAGE_KEY}-user`;

function sessionWriteAllowed(value: string): boolean {
  if (sessionWritesBlocked) return false;
  if (!sessionWriteGate) return true;
  try {
    return sessionWriteGate(value);
  } catch (error) {
    // Refuse rather than throw into supabase-js: a refused save costs a sign-in, never an account.
    console.error('[backend] the session write gate threw', error);
    return false;
  }
}

// Counts clients. The app only ever has one; resetSupabaseForTests retires it, and a retired
// client's refresh retries (still running on timers) must not reach the next test's server or
// overwrite its stored session.
let generation = 0;

// What supabase-js reads and writes: the SQLite-backed localStorage, with the block and gate above.
function sessionStorageFor(live: () => boolean) {
  return {
    getItem: (key: string) => globalThis.localStorage.getItem(key),
    setItem: (key: string, value: string) => {
      if (!live()) return;
      if (isSessionKey(key) && !sessionWriteAllowed(value)) return;
      globalThis.localStorage.setItem(key, value);
    },
    removeItem: (key: string) => {
      if (live()) globalThis.localStorage.removeItem(key);
    },
  };
}
let appStateSubscription: NativeEventSubscription | null = null;

function followAppState(auth: SupabaseClient['auth']) {
  // React Native has no page visibility events, so token refresh runs only while the app is in
  // the foreground (SDK 58 guide). `change` doesn't fire for the state the app is already in.
  const apply = (state: AppStateStatus) => {
    if (state === 'active') void auth.startAutoRefresh();
    else void auth.stopAutoRefresh();
  };
  appStateSubscription = AppState.addEventListener('change', apply);
  if (AppState.currentState === 'active') apply('active');
}

/** The client, or `null` when the backend isn't configured. */
export function getSupabase(): SupabaseClient | null {
  if (client) return client;
  const config = getBackendConfig();
  if (!config.configured) return null;

  // Installs the SQLite-backed `localStorage` only now, on first use.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('expo-sqlite/localStorage/install');

  const mine = ++generation;
  const live = () => mine === generation;
  try {
    client = createClient(config.url, config.key, {
      auth: {
        storage: sessionStorageFor(live),
        storageKey: SESSION_STORAGE_KEY,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
      // Looked up per request, so a fetch swapped in later (tests, polyfills) is used.
      // A retired client fails like a dropped connection, which supabase-js treats as offline.
      global: {
        fetch: (...args: Parameters<typeof fetch>) =>
          live() ? globalThis.fetch(...args) : Promise.reject(new TypeError('Network request failed')),
      },
    });
  } catch (error) {
    // A config readBackendConfig accepted but supabase-js didn't: no backend, never a crash.
    console.error('[backend] could not create the Supabase client', error);
    client = null;
    return null;
  }
  followAppState(client.auth);
  return client;
}

/** Tests only: stop the refresh timer, drop the listener, and forget and retire the client. */
export function resetSupabaseForTests(): void {
  appStateSubscription?.remove();
  appStateSubscription = null;
  if (client) void client.auth.stopAutoRefresh();
  client = null;
  generation += 1;
  sessionWritesBlocked = false;
  sessionWriteGate = null;
}
