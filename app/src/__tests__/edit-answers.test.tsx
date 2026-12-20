// Device report 2026-12-05: the answers are asked once, then edited from the result.

import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { AppState } from 'react-native';

import { resetAccountForTests } from '@/account/store';
import { resetSessionForTests } from '@/backend/session';
import * as scansRepo from '@/storage/scansRepo';
import { FakeDiagnoseServer, SICK_BODY } from '@/testing/fakeDiagnoseServer';
import { DOCUMENT, fakeFs } from '@/testing/fileSystemFake';
import { mockCamera, mockSqlite } from '@/testing/nativeMocks';

jest.mock('expo-font', () => ({
  ...jest.requireActual('expo-font'),
  useFonts: () => [true, null],
}));

// Real scan ids: the shared mock repeats ids across tests, and a closing scan from one test would
// then name the next test's row.
jest.mock('expo-crypto', () => ({
  ...jest.requireActual('../testing/nativeMocks').cryptoModule,
  randomUUID: () => jest.requireActual('crypto').randomUUID(),
}));

// No 1.2 s pause per test.
jest.mock('@/scan/runDiagnosis', () => {
  const actual = jest.requireActual('@/scan/runDiagnosis');
  return {
    ...actual,
    runDiagnosis: (input: unknown, options: object) => actual.runDiagnosis(input, { minMs: 0, ...options }),
  };
});

let server: FakeDiagnoseServer;

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  server = new FakeDiagnoseServer();
  globalThis.fetch = server.fetch as unknown as typeof fetch;
  mockCamera.setPermission('granted');
});

afterEach(() => {
  resetSessionForTests();
  resetAccountForTests();
  jest.restoreAllMocks();
});

type Row = Record<string, string | number | null>;
const scans = () => mockSqlite.db().getAllAsync<Row>('SELECT * FROM scans', []);

async function shoot() {
  const view = await renderRouter('./src/app', { initialUrl: '/scan' });
  await screen.findByRole('button', { name: 'Close camera', includeHiddenElements: true }, { timeout: 5000 });
  await fireEvent.press(screen.getByRole('button', { name: 'Take photo' }));
  return view;
}

async function openReadyScan() {
  server.answers = ['offline', { status: 200, body: SICK_BODY }];
  const view = await shoot();
  await screen.findByRole('header', { name: "Can't diagnose without internet" });
  await fireEvent.press(screen.getByRole('button', { name: 'Scan later' }));
  await fireEvent.press(await screen.findByRole('button', { name: /Diagnosis ready · See result/ }));
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
  return view;
}

async function answerAll(view: Awaited<ReturnType<typeof openReadyScan>>) {
  await fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'About once a week' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('button', { name: "I'm not sure" }));
  await fireEvent.press(screen.getByRole('button', { name: "I'm not sure" }));
  await fireEvent.press(screen.getByRole('button', { name: "I'm not sure" }));
  await waitFor(() => expect(view).toHavePathname('/scan/result'));
}

test('a reopened scan goes straight to the result with the answers given before', async () => {
  const view = await openReadyScan();
  await answerAll(view);
  expect((await scans())[0]).toMatchObject({ status: 'ready', question_answer: 'yes' });
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(view).toHavePathname('/plants'));

  await fireEvent.press(await screen.findByRole('button', { name: /Diagnosis ready · See result/ }));
  await waitFor(() => expect(view).toHavePathname('/scan/result'));
  expect(screen.getByText('Watered weekly')).toBeOnTheScreen();
});

test('the result could not be stored: the answers are, and show once it is fetched again', async () => {
  jest.spyOn(scansRepo, 'markReady').mockRejectedValueOnce(new Error('disk'));
  server.answers = [{ status: 200, body: SICK_BODY }, { status: 200, body: SICK_BODY }];
  const view = await shoot();
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
  await answerAll(view);
  expect((await scans())[0]).toMatchObject({ status: 'pending', question_answer: 'yes' });
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(view).toHavePathname('/plants'));

  await fireEvent.press(await screen.findByRole('button', { name: /Diagnosis ready · See result/ }));
  await waitFor(() => expect(view).toHavePathname('/scan/result'));
  expect(screen.getByText('Watered weekly')).toBeOnTheScreen();
});

test('Edit answers: choices preselected, the new answer shows and is stored', async () => {
  const view = await openReadyScan();
  await answerAll(view);
  await fireEvent.press(screen.getByRole('button', { name: 'Edit answers' }));
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
  expect(screen.getByRole('radio', { name: 'Yes' })).toBeChecked();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'When the soil feels dry' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('button', { name: 'See my diagnosis' }));
  await waitFor(() => expect(view).toHavePathname('/scan/result'));
  expect(screen.getByText('Watered when dry')).toBeOnTheScreen();
  expect(screen.queryByText('Watered weekly')).toBeNull();
  expect(JSON.parse((await scans())[0].answers as string).watering).toBe('water_when_dry');
});

test('Edit answers, then back out: the earlier answers stay', async () => {
  const view = await openReadyScan();
  await answerAll(view);
  await fireEvent.press(screen.getByRole('button', { name: 'Edit answers' }));
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'When the soil feels dry' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Previous question' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Back to result' }));
  await waitFor(() => expect(view).toHavePathname('/scan/result'));
  expect(screen.getByText('Watered weekly')).toBeOnTheScreen();
  expect(screen.queryByText('Watered when dry')).toBeNull();
});

// Seen on the device: a double tap stacked two question screens.
test('a double tap on Edit answers opens the questions once', async () => {
  const view = await openReadyScan();
  await answerAll(view);
  const edit = screen.getByRole('button', { name: 'Edit answers' });
  await act(async () => {
    fireEvent.press(edit);
    fireEvent.press(edit);
  });
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
  await fireEvent.press(screen.getByRole('button', { name: 'Back to result' }));
  await waitFor(() => expect(view).toHavePathname('/scan/result'));
  // And it opens again afterwards.
  await fireEvent.press(screen.getByRole('button', { name: 'Edit answers' }));
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
});

test('editing shows which questions were answered as not sure', async () => {
  const view = await openReadyScan();
  await answerAll(view);
  await fireEvent.press(screen.getByRole('button', { name: 'Edit answers' }));
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
  const notSure = () => screen.getByRole('button', { name: "I'm not sure" });
  expect(notSure()).not.toBeSelected();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  expect(notSure()).toBeSelected();
  expect(screen.getByText("✓ I'm not sure")).toBeOnTheScreen();
  // Picking an option replaces it.
  await fireEvent.press(screen.getByRole('radio', { name: 'Medium light' }));
  expect(notSure()).not.toBeSelected();
});

// A Kindwise scan used one of the month's free scans, so leaving its result must not lose it.
test('Back on an unsaved Kindwise result leaves without asking, and My Plants keeps it', async () => {
  const view = await shoot();
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
  await answerAll(view);
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(screen.queryByRole('header', { name: 'Leave without saving?' })).toBeNull();
  await waitFor(() => expect(view).toHavePathname('/plants'));

  await fireEvent.press(await screen.findByRole('button', { name: /Diagnosis ready · See result/ }));
  await waitFor(() => expect(view).toHavePathname('/scan/result'));
  expect(screen.getByText('Watered weekly')).toBeOnTheScreen();
  const [row] = await scans();
  expect(row).toMatchObject({ status: 'ready', deleted_at: null });
  expect(fakeFs.has(`${DOCUMENT}/${row.photo_path}`)).toBe(true);
});

test('Retake and a new photo: the earlier result and its photo stay', async () => {
  const view = await shoot();
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));
  await answerAll(view);
  const [first] = await scans();
  await fireEvent.press(screen.getByRole('button', { name: 'Retake photo' }));
  await waitFor(() => expect(view).toHavePathname('/scan'));
  await fireEvent.press(screen.getByRole('button', { name: 'Take photo' }));
  await waitFor(() => expect(view).toHavePathname('/scan/questions'));

  const rows = await scans();
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.id === first.id)).toMatchObject({ status: 'ready', deleted_at: null });
  expect(fakeFs.has(`${DOCUMENT}/${first.photo_path}`)).toBe(true);
});
