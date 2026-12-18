// package.json sets "workerIdleMemoryLimit": "1MB", so every test file gets a fresh worker.
// On Linux (CI), a worker that had already run many files hung forever in a later file: React's
// act() flush kept being re-queued with an empty act queue, so the test timed out and the worker
// spun at 100% CPU (useResendTimer and TabBar were the usual victims). A fresh worker per file
// never hangs. ponytail: worker restart per file costs ~1 s each; find what leaks across files
// (something keeps calling act after its file ended) and drop the limit if test time matters.

// Native modules have no JS implementation in jest. These stand-ins live in
// src/testing; tests drive them through its mock* controls.
jest.mock('expo-file-system', () => require('./src/testing/fileSystemFake').fileSystemModule);
jest.mock('expo-camera', () => require('./src/testing/nativeMocks').cameraModule);
jest.mock('expo-image-picker', () => require('./src/testing/nativeMocks').imagePickerModule);
jest.mock(
  'expo-image-manipulator',
  () => require('./src/testing/nativeMocks').imageManipulatorModule,
);
jest.mock('expo-crypto', () => require('./src/testing/nativeMocks').cryptoModule);
jest.mock('expo-sqlite', () => require('./src/testing/nativeMocks').sqliteModule);
jest.mock('expo-sqlite/kv-store', () => require('./src/testing/nativeMocks').kvStoreModule);
// The real one installs a SQLite-backed global `localStorage` (used for the Supabase session).
jest.mock('expo-sqlite/localStorage/install', () => {
  require('./src/testing/fakeLocalStorage').installFakeLocalStorage();
  return {};
});

// Compile sql.js before any test renders; see loadSqlJs in src/testing/sqljs.ts.
beforeAll(() => require('./src/testing/sqljs').loadSqlJs());

beforeEach(() => {
  require('./src/testing/nativeMocks').resetNativeMocks();
  require('./src/testing/fakeLocalStorage').fakeLocalStorage.clear();
});
