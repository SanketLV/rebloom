import { createClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus } from 'react-native';

import { fakeLocalStorage } from '@/testing/fakeLocalStorage';

import {
  blockSessionWrites,
  getSupabase,
  resetSupabaseForTests,
  SESSION_STORAGE_KEY,
  setSessionWriteGate,
} from '../supabase';

jest.mock('@supabase/supabase-js', () => {
  const actual = jest.requireActual('@supabase/supabase-js');
  return { ...actual, createClient: jest.fn(actual.createClient) };
});

const createClientMock = createClient as jest.MockedFunction<typeof createClient>;

const URL = 'https://abc.supabase.co';
const KEY = 'sb_publishable_test';

let appStateHandler: ((state: AppStateStatus) => void) | undefined;
let removeListener: jest.Mock;

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = URL;
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = KEY;
  createClientMock.mockClear();
  removeListener = jest.fn();
  appStateHandler = undefined;
  // React Native's jest setup already mocks addEventListener, so spyOn returns that same mock
  // and restoreAllMocks doesn't reset it: clear its calls here.
  jest
    .spyOn(AppState, 'addEventListener')
    .mockClear()
    .mockImplementation((_type, handler) => {
      appStateHandler = handler as (state: AppStateStatus) => void;
      return { remove: removeListener } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  globalThis.fetch = jest.fn(() => Promise.reject(new TypeError('Network request failed')));
});

afterEach(() => {
  resetSupabaseForTests();
  jest.restoreAllMocks();
});

// T6 (spike): the real supabase-js client loads in jest-expo over the fake localStorage and a
// mocked fetch, and reading the session with nothing stored makes no request.
test('a real client over the fake storage reads no session and makes no request', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('expo-sqlite/localStorage/install');
  const fetchMock = jest.fn();
  const client = jest.requireActual('@supabase/supabase-js').createClient(URL, KEY, {
    auth: {
      storage: globalThis.localStorage,
      autoRefreshToken: false,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
    global: { fetch: fetchMock },
  });

  const { data, error } = await client.auth.getSession();

  expect(error).toBeNull();
  expect(data.session).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(globalThis.localStorage).toBe(fakeLocalStorage);
});

describe('getSupabase', () => {
  test('importing the module makes no client', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../supabase');
    });
    expect(createClientMock).not.toHaveBeenCalled();
    expect(AppState.addEventListener).not.toHaveBeenCalled();
  });

  test('makes the client once, with the session stored in localStorage and PKCE', async () => {
    const first = getSupabase()!;
    const second = getSupabase();

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(createClientMock).toHaveBeenCalledTimes(1);
    const [url, key, options] = createClientMock.mock.calls[0];
    expect(url).toBe(URL);
    expect(key).toBe(KEY);
    const storage = options?.auth?.storage as Storage;
    storage.setItem('probe', 'x');
    expect(fakeLocalStorage.getItem('probe')).toBe('x');
    expect(options?.auth).toMatchObject({
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    });
    await first.auth.getSession();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test('not configured → null, and no client or listener', () => {
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    expect(getSupabase()).toBeNull();
    expect(createClientMock).not.toHaveBeenCalled();
    expect(AppState.addEventListener).not.toHaveBeenCalled();
  });

  test('auto refresh follows the app state, and the listener is added once', () => {
    const client = getSupabase()!;
    const start = jest.spyOn(client.auth, 'startAutoRefresh').mockResolvedValue(undefined);
    const stop = jest.spyOn(client.auth, 'stopAutoRefresh').mockResolvedValue(undefined);
    getSupabase();

    expect(AppState.addEventListener).toHaveBeenCalledTimes(1);
    appStateHandler?.('active');
    expect(start).toHaveBeenCalledTimes(1);
    appStateHandler?.('background');
    appStateHandler?.('inactive');
    expect(stop).toHaveBeenCalledTimes(2);
  });

  test('starts auto refresh at once when the app is already active', () => {
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    const realCreate = createClientMock.getMockImplementation()!;
    let started = 0;
    createClientMock.mockImplementationOnce((...args) => {
      const client = realCreate(...args);
      jest.spyOn(client.auth, 'startAutoRefresh').mockImplementation(async () => {
        started += 1;
      });
      return client;
    });

    getSupabase();

    expect(started).toBe(1);
  });

  test('if supabase-js still refuses the config, the backend is off instead of crashing', () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
    createClientMock.mockImplementationOnce(() => {
      throw new Error('Invalid supabaseUrl');
    });

    expect(getSupabase()).toBeNull();
    expect(logged).toHaveBeenCalled();
    expect(AppState.addEventListener).not.toHaveBeenCalled();
  });

  test('reset removes the AppState listener and forgets the client', () => {
    const first = getSupabase()!;
    resetSupabaseForTests();
    expect(removeListener).toHaveBeenCalledTimes(1);
    expect(getSupabase()).not.toBe(first);
  });

  // A dropped client's refresh retries keep running on real timers after its test. They used to
  // reach the next test's server and overwrite its stored session (session.test.ts flaked on CI).
  test('a client dropped by reset can no longer call the server or change the stored session', async () => {
    getSupabase();
    const options = createClientMock.mock.calls[0][2]!;
    const oldStorage = options.auth!.storage as Storage;
    const oldFetch = options.global!.fetch!;
    resetSupabaseForTests();

    const next = jest.fn(() => Promise.resolve({ ok: true } as Response));
    globalThis.fetch = next;
    fakeLocalStorage.setItem(SESSION_STORAGE_KEY, 'current');

    await expect(oldFetch(`${URL}/auth/v1/token`)).rejects.toThrow(TypeError);
    expect(next).not.toHaveBeenCalled();
    oldStorage.setItem(SESSION_STORAGE_KEY, 'stale');
    oldStorage.removeItem(SESSION_STORAGE_KEY);
    expect(fakeLocalStorage.getItem(SESSION_STORAGE_KEY)).toBe('current');
  });
});

// late-anonymous-sign-in spec R1, R6: supabase-js saves the session through our adapter, and the
// gate session.ts installs decides which saves reach the phone.
describe('session write gate', () => {
  const storage = () => {
    getSupabase();
    return createClientMock.mock.calls[0][2]?.auth?.storage as Storage;
  };

  test('with no gate installed, session writes go through', () => {
    storage().setItem(SESSION_STORAGE_KEY, 'a');
    expect(fakeLocalStorage.getItem(SESSION_STORAGE_KEY)).toBe('a');
  });

  test('the gate decides for both session keys and is asked for nothing else', () => {
    const gate = jest.fn(() => false);
    setSessionWriteGate(gate);
    const store = storage();
    store.setItem(SESSION_STORAGE_KEY, 'refused');
    store.setItem(`${SESSION_STORAGE_KEY}-user`, 'refused too');
    store.setItem(`${SESSION_STORAGE_KEY}-code-verifier`, 'pkce');
    expect(fakeLocalStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(fakeLocalStorage.getItem(`${SESSION_STORAGE_KEY}-user`)).toBeNull();
    expect(fakeLocalStorage.getItem(`${SESSION_STORAGE_KEY}-code-verifier`)).toBe('pkce');
    expect(gate.mock.calls).toEqual([['refused'], ['refused too']]);

    gate.mockReturnValue(true);
    store.setItem(SESSION_STORAGE_KEY, 'passed');
    expect(fakeLocalStorage.getItem(SESSION_STORAGE_KEY)).toBe('passed');
  });

  test('a gate that throws refuses the write and never throws into supabase-js', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    setSessionWriteGate(() => {
      throw new Error('boom');
    });
    expect(() => storage().setItem(SESSION_STORAGE_KEY, 'x')).not.toThrow();
    expect(fakeLocalStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(error).toHaveBeenCalled();
  });

  test('a sign-out block refuses before the gate is asked', () => {
    const gate = jest.fn(() => true);
    setSessionWriteGate(gate);
    blockSessionWrites(true);
    storage().setItem(SESSION_STORAGE_KEY, 'x');
    expect(fakeLocalStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(gate).not.toHaveBeenCalled();
  });

  test('reset removes the gate', () => {
    setSessionWriteGate(() => false);
    resetSupabaseForTests();
    storage().setItem(SESSION_STORAGE_KEY, 'a');
    expect(fakeLocalStorage.getItem(SESSION_STORAGE_KEY)).toBe('a');
  });
});
