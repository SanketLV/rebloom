import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import { insertPlant } from '@/storage/plantsRepo';
import { persistScan } from '@/storage/scansRepo';
import { DOCUMENT } from '@/testing/fileSystemFake';
import { mockSqlite } from '@/testing/nativeMocks';

jest.mock('expo-font', () => ({
  ...jest.requireActual('expo-font'),
  useFonts: () => [true, null],
}));

async function openMyPlants() {
  const view = await renderRouter('./src/app', { initialUrl: '/plants' });
  await screen.findByRole('header', { name: 'My Plants' });
  return view;
}

async function savePlant(
  id: string,
  name: string,
  room: string | null,
  at: string,
  diagnoserId = 'fake-v1',
) {
  const db = mockSqlite.db();
  await insertPlant(db, { id, name, room }, at);
  await persistScan(
    db,
    {
      id: `scan-${id}`,
      plantId: id,
      photoPath: `photos/scan-${id}.jpg`,
      diagnoserId,
      modelResult: [{ conditionId: 'sunburn', confidence: 0.7 }],
      answers: {},
      finalResult: [{ conditionId: 'sunburn', confidence: 0.7 }],
    },
    at,
  );
}

// The list reloads whenever the tab comes back into view.
async function revisit() {
  await fireEvent.press(screen.getByRole('tab', { name: 'Today' }));
  await fireEvent.press(screen.getByRole('tab', { name: 'My Plants' }));
}

test('with no plants, invites the first scan', async () => {
  const view = await openMyPlants();
  expect(await screen.findByRole('header', { name: 'No plants yet' })).toBeOnTheScreen();
  expect(screen.queryByText(/free diagnosis|recovery/i)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Scan your first plant' }));
  expect(view).toHavePathname('/scan');
});

test('lists saved plants newest first with room, diagnosis and photo', async () => {
  await openMyPlants();
  await screen.findByRole('header', { name: 'No plants yet' });
  await savePlant('a', 'Old fern', 'Kitchen', '2026-10-20T09:00:00.000Z', 'tflite-v1');
  await savePlant('b', 'New pothos', null, '2026-10-24T09:00:00.000Z');
  await revisit();

  const rows = await screen.findAllByTestId('plant-row');
  expect(rows).toHaveLength(2);
  expect(within(rows[0]).getByText('New pothos')).toBeOnTheScreen();
  expect(within(rows[1]).getByText('Old fern')).toBeOnTheScreen();
  expect(within(rows[1]).getByText(/Kitchen/)).toBeOnTheScreen();
  expect(within(rows[0]).getByText('Sunburn')).toBeOnTheScreen();

  const photo = within(rows[0]).getByLabelText('Photo of New pothos');
  expect(photo.props.source).toEqual({ uri: `${DOCUMENT}/photos/scan-b.jpg` });
});

test('plants diagnosed by the fake engine are marked Demo', async () => {
  await openMyPlants();
  await screen.findByRole('header', { name: 'No plants yet' });
  await savePlant('a', 'Real one', null, '2026-10-20T09:00:00.000Z', 'tflite-v1');
  await savePlant('b', 'Fake one', null, '2026-10-24T09:00:00.000Z', 'fake-v1');
  await revisit();

  const rows = await screen.findAllByTestId('plant-row');
  expect(within(rows[0]).getByText('Demo')).toBeOnTheScreen();
  expect(within(rows[1]).queryByText('Demo')).toBeNull();
});

test('a list that fails to load shows a message, not a crash', async () => {
  await openMyPlants();
  await screen.findByRole('header', { name: 'No plants yet' });
  await mockSqlite.db().execAsync('DROP TABLE plants');
  await revisit();
  await waitFor(() => expect(screen.getByText("Couldn't load your plants.")).toBeOnTheScreen());
});

async function showSaved(...plants: Parameters<typeof savePlant>[]) {
  const view = await openMyPlants();
  await screen.findByRole('header', { name: 'No plants yet' });
  for (const plant of plants) await savePlant(...plant);
  await revisit();
  await screen.findAllByTestId('plant-row');
  return view;
}

test('a plant row is one button that names the plant and says it opens the plan', async () => {
  await showSaved(
    ['a', 'Old fern', 'Kitchen', '2026-10-20T09:00:00.000Z', 'tflite-v1'],
    ['b', 'New pothos', null, '2026-10-24T09:00:00.000Z'],
  );
  expect(
    screen.getByRole('button', {
      name: /^Old fern, Kitchen, saved .+2026.*, Sunburn\. Opens treatment plan$/,
    }),
  ).toBeOnTheScreen();
  expect(
    screen.getByRole('button', {
      name: /^New pothos, saved .+, Sunburn, demo diagnosis\. Opens treatment plan$/,
    }),
  ).toBeOnTheScreen();
});

test('tapping a plant opens its plan once, and Back returns to My Plants', async () => {
  const view = await showSaved(['a', 'Old fern', null, '2026-10-20T09:00:00.000Z']);
  const row = screen.getByRole('button', { name: /^Old fern/ });
  await act(async () => {
    fireEvent.press(row);
    fireEvent.press(row);
  });
  await waitFor(() => expect(view).toHavePathname('/plant/a'));
  expect(await screen.findByRole('header', { name: 'Sunburn' })).toBeOnTheScreen();

  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(view).toHavePathname('/plants'));

  // The guard is released, so it opens again.
  await fireEvent.press(screen.getByRole('button', { name: /^Old fern/ }));
  await waitFor(() => expect(view).toHavePathname('/plant/a'));
});

test('a double tap on a ready scan opens it once', async () => {
  const view = await openMyPlants();
  await persistScan(
    mockSqlite.db(),
    {
      id: 'scan-r',
      plantId: null,
      photoPath: 'photos/scan-r.jpg',
      diagnoserId: 'fake-v1',
      modelResult: [{ conditionId: 'sunburn', confidence: 0.7 }],
      answers: {},
      finalResult: [{ conditionId: 'sunburn', confidence: 0.7 }],
    },
    '2026-10-20T09:00:00.000Z',
  );
  await revisit();
  const row = await screen.findByRole('button', { name: /Diagnosis ready/ });
  await act(async () => {
    fireEvent.press(row);
    fireEvent.press(row);
  });
  await waitFor(() => expect(view).not.toHavePathname('/plants'));
  const stack = view.getRouterState()?.routes.find((r) => r.name === '__root')?.state ?? view.getRouterState();
  expect(stack?.routes.filter((r) => r.name === 'scan')).toHaveLength(1);

  // The guard is released, so it opens again.
  await act(async () => router.back());
  await waitFor(() => expect(view).toHavePathname('/plants'));
  await fireEvent.press(await screen.findByRole('button', { name: /Diagnosis ready/ }));
  await waitFor(() => expect(view).not.toHavePathname('/plants'));
});

test('a plant with no readable diagnosis is not a button', async () => {
  await openMyPlants();
  await screen.findByRole('header', { name: 'No plants yet' });
  await savePlant('a', 'Broken one', null, '2026-10-20T09:00:00.000Z');
  await mockSqlite.db().runAsync("UPDATE scans SET final_result = 'broken'", []);
  await revisit();

  expect(await screen.findByText('Broken one')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Broken one/ })).toBeNull();
});
