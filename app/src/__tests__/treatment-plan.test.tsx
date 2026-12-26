import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { AccessibilityInfo, BackHandler } from 'react-native';

import type { Diagnosis } from '@/diagnosis/types';
import { formatDay } from '@/plants/formatDay';
import * as saveScan from '@/scan/saveScan';
import * as plantsRepo from '@/storage/plantsRepo';
import { persistScan, replaceFeedback, type ScanInput } from '@/storage/scansRepo';
import { DOCUMENT, fakeFs } from '@/testing/fileSystemFake';
import { KINDWISE_NOTES } from '@/testing/kindwiseNotes';
import { mockCamera, mockKvStore, mockSqlite } from '@/testing/nativeMocks';

jest.mock('expo-font', () => ({
  ...jest.requireActual('expo-font'),
  useFonts: () => [true, null],
}));

const mockDiagnose = jest.fn<Promise<Diagnosis>, unknown[]>();
jest.mock('@/diagnosis/engine', () => ({
  diagnoser: { id: 'fake-v1', diagnose: (...args: unknown[]) => mockDiagnose(...args) },
}));

jest.mock('@/scan/runDiagnosis', () => {
  const actual = jest.requireActual('@/scan/runDiagnosis');
  return {
    ...actual,
    runDiagnosis: (input: unknown, options: object) =>
      actual.runDiagnosis(input, { minMs: 0, timeoutMs: 10_000, ...options }),
  };
});

const disease = (id: string, name: string) => ({
  id,
  name,
  commonNames: [],
  description: `About ${name}.`,
});

const TREATMENT = {
  under: { biological: ['Soak the pot.'], prevention: [], chemical: [] },
  over: {
    biological: ['Repot in fresh mix.'],
    prevention: ['Let the soil dry.'],
    chemical: ['Use a fungicide.'],
  },
};

// Underwatering leads until the answers move overwatering to the top.
const KINDWISE: Diagnosis = {
  diagnoserId: 'kindwise-v1',
  candidates: [
    { conditionId: 'underwatering', confidence: 0.6, disease: disease('under', 'water deficiency') },
    { conditionId: 'overwatering', confidence: 0.3, disease: disease('over', 'water excess') },
    { conditionId: 'low_light', confidence: 0.06 },
  ],
  species: [{ name: 'Monstera deliciosa', commonNames: [], probability: 0.9 }],
  treatment: TREATMENT,
};

const DEMO: Diagnosis = {
  diagnoserId: 'fake-v1',
  candidates: [
    { conditionId: 'underwatering', confidence: 0.6 },
    { conditionId: 'overwatering', confidence: 0.3 },
  ],
};

const androidBack = {
  listeners: [] as { handler: () => boolean | null | undefined; removed: boolean }[],
  async press() {
    await act(async () => {
      for (const entry of [...androidBack.listeners].reverse()) {
        if (!entry.removed && entry.handler()) return;
      }
      if (router.canGoBack()) router.back();
    });
  },
};

beforeEach(() => {
  androidBack.listeners = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    const entry = { handler: handler as () => boolean, removed: false };
    androidBack.listeners.push(entry);
    return { remove: () => void (entry.removed = true) };
  });
  mockCamera.setPermission('granted');
  mockDiagnose.mockReset();
  mockDiagnose.mockResolvedValue(KINDWISE);
});

afterEach(() => jest.restoreAllMocks());

const back = () => fireEvent.press(screen.getByRole('button', { name: 'Back' }));
const showReference = async () =>
  fireEvent.press(await screen.findByRole('button', { name: 'Original care notes' }));

describe('from a scan result', () => {
  async function reachResult(location = 'Indoors in a pot') {
    const view = await renderRouter('./src/app', { initialUrl: '/scan' });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Take photo' }, { timeout: 5000 }),
    );
    const anyway = async () => {
      const button = screen.queryByRole('button', { name: 'Use it anyway' });
      if (button) await fireEvent.press(button);
    };
    await waitFor(() =>
      expect(
        screen.queryByText('How often do you water it?') ??
          screen.queryByRole('button', { name: 'Use it anyway' }),
      ).toBeTruthy(),
    );
    await anyway();
    await screen.findByText('How often do you water it?');
    const answers = ['Every 2–3 days', 'Bright, indirect light', 'Repotted it', location];
    for (const [i, answer] of answers.entries()) {
      await fireEvent.press(screen.getByRole('radio', { name: answer }));
      await fireEvent.press(
        screen.getByRole('button', { name: i === answers.length - 1 ? 'See my diagnosis' : 'Continue' }),
      );
    }
    await screen.findByText('Most likely');
    return view;
  }

  const openPlan = async (view: Awaited<ReturnType<typeof reachResult>>, name: string) => {
    await fireEvent.press(screen.getByRole('button', { name }));
    await waitFor(() => expect(view).toHavePathname('/scan/treatment'));
  };

  test('shows the notes of the problem the answers moved to the top, and Back returns', async () => {
    const view = await reachResult();
    await openPlan(view, 'See treatment plan');

    expect(screen.getByRole('header', { name: 'Overwatering' })).toBeOnTheScreen();
    expect(screen.getByText('Monstera deliciosa')).toBeOnTheScreen();
    await showReference();
    expect(screen.getByText('Repot in fresh mix.')).toBeOnTheScreen();
    expect(screen.getByText('Let the soil dry.')).toBeOnTheScreen();
    expect(screen.getByText('About water excess.')).toBeOnTheScreen();
    expect(screen.queryByText('Soak the pot.')).toBeNull();
    expect(screen.queryByText('Use a fungicide.')).toBeNull();
    // Said even for a fresh scan: a result reopened from My Plants can be days old.
    expect(screen.getByText(/^From your scan on /)).toBeOnTheScreen();

    await back();
    await waitFor(() => expect(view).toHavePathname('/scan/result'));

    await openPlan(view, 'See treatment plan');
    await androidBack.press();
    await waitFor(() => expect(view).toHavePathname('/scan/result'));
  });

  test('an action recorded during a scan opens the existing save sheet and saves with the plant', async () => {
    const view = await reachResult();
    await openPlan(view, 'See treatment plan');
    await fireEvent.press(screen.getByRole('button', { name: 'Stays wet or puddles form' }));
    const confirmed = Date.now();
    await fireEvent.press(screen.getByRole('button', { name: 'I did this' }));
    await screen.findByText(/Keep your recovery log/);
    jest.setSystemTime(confirmed + 86_400_000);
    await fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    await editWatering('Every 2–3 days');
    await openPlan(view, 'See treatment plan');
    expect(await screen.findByText('Give excess water a way out')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Save plant to start tracking' }));
    await screen.findByText(/Keep your recovery log/);
    await fireEvent.press(screen.getByRole('button', { name: 'Save plant' }));
    await waitFor(() => expect(view).toHavePathname('/plants'));
    const [check] = await plantsRepo.scheduledChecks(mockSqlite.db(), new Date().toISOString());
    expect(check && 'watch' in check ? check.watch : null).toMatch(/draining/);
    expect(check.dueAt).toBe(new Date(confirmed + 2 * 86_400_000).toISOString());
    expect(mockDiagnose).toHaveBeenCalledTimes(1);
  });

  test('an unsure result stays unsure on the plan', async () => {
    mockDiagnose.mockResolvedValue({
      ...KINDWISE,
      candidates: [{ ...KINDWISE.candidates[1], confidence: 0.4 }],
      species: [{ name: 'Monstera deliciosa', commonNames: [], probability: 0.1 }],
    });
    const view = await reachResult();
    await openPlan(view, 'See treatment plan anyway');

    expect(screen.getByText("We're not sure yet")).toBeOnTheScreen();
    expect(screen.getByText('Species not sure')).toBeOnTheScreen();
    expect(screen.queryByText('Monstera deliciosa')).toBeNull();
  });

  test('a demo scan has no species line or care steps, and keeps its badge', async () => {
    mockDiagnose.mockResolvedValue(DEMO);
    const view = await reachResult();
    await openPlan(view, 'See treatment plan');

    expect(screen.getByText("We don't have care steps for this one yet.")).toBeOnTheScreen();
    expect(screen.getByText('Demo diagnosis')).toBeOnTheScreen();
    expect(screen.queryByText('Species not sure')).toBeNull();
  });

  async function giveFeedback(verdict: 'Yes' | 'No') {
    await fireEvent.press(screen.getByRole('button', { name: "Doesn't look right?" }));
    await fireEvent.press(screen.getByRole('button', { name: verdict }));
    if (verdict === 'No') {
      await fireEvent.press(screen.getByRole('radio', { name: 'Something else' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Save my answer' }));
    }
    await fireEvent.press(await screen.findByRole('button', { name: 'Done' }));
  }

  test('after "No" the plan says so and hides chemical, until the answer changes', async () => {
    const view = await reachResult();
    await giveFeedback('No');
    await openPlan(view, 'See treatment plan');
    expect(screen.getByText("You said this diagnosis wasn't right.")).toBeOnTheScreen();
    expect(screen.queryByText('Chemical treatment')).toBeNull();

    await back();
    await waitFor(() => expect(view).toHavePathname('/scan/result'));
    await giveFeedback('Yes');
    await openPlan(view, 'See treatment plan');
    expect(screen.queryByText("You said this diagnosis wasn't right.")).toBeNull();
    expect(screen.getByText('How does the soil feel near the roots?')).toBeOnTheScreen();
    expect(screen.queryByText('Use a fungicide.')).toBeNull();
  });

  async function editWatering(answer: string) {
    await fireEvent.press(screen.getByRole('button', { name: 'Edit answers' }));
    await fireEvent.press(await screen.findByRole('radio', { name: answer }));
    for (const name of ['Continue', 'Continue', 'Continue', 'See my diagnosis']) {
      await fireEvent.press(screen.getByRole('button', { name }));
    }
    await screen.findByText('Most likely');
  }

  const REJECTED = "You said this diagnosis wasn't right.";

  // treatment-protocols-v1: the plan fits where the plant grows.
  test('"In the ground" hides the repot note and keeps the rest', async () => {
    const view = await reachResult('In the ground');
    expect(screen.getByText('In the ground')).toBeOnTheScreen();
    await openPlan(view, 'See treatment plan');
    expect(screen.getByRole('header', { name: 'Overwatering' })).toBeOnTheScreen();
    await showReference();
    expect(screen.queryByText('Repot in fresh mix.')).toBeNull();
    expect(screen.getByText('Let the soil dry.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Stays wet or puddles form' }));
    expect(screen.getByText('Check in 2 days')).toBeOnTheScreen();
  });

  test('editing the answer to a pot brings the repot note back', async () => {
    const view = await reachResult('In the ground');
    await openPlan(view, 'See treatment plan');
    expect(screen.queryByText('Repot in fresh mix.')).toBeNull();
    await back();
    await waitFor(() => expect(view).toHavePathname('/scan/result'));
    await fireEvent.press(screen.getByRole('button', { name: 'Edit answers' }));
    for (let i = 0; i < 3; i += 1) {
      await fireEvent.press(await screen.findByRole('button', { name: 'Continue' }));
    }
    await fireEvent.press(screen.getByRole('radio', { name: 'Outdoors in a pot' }));
    await fireEvent.press(screen.getByRole('button', { name: 'See my diagnosis' }));
    await screen.findByText('Outdoors in a pot');
    await openPlan(view, 'See treatment plan');
    await showReference();
    expect(screen.getByText('Repot in fresh mix.')).toBeOnTheScreen();
  });

  // PR #48 review: "No" was said about one problem, not about whatever tops the ranking later.
  test('"No" stays with its problem when edited answers move another one to the top', async () => {
    const view = await reachResult();
    await giveFeedback('No');
    await editWatering('Every 2 weeks or less');
    await openPlan(view, 'See treatment plan');
    expect(screen.getByRole('header', { name: 'Underwatering' })).toBeOnTheScreen();
    expect(screen.queryByText(REJECTED)).toBeNull();

    await back();
    await waitFor(() => expect(view).toHavePathname('/scan/result'));
    await editWatering('Every 2–3 days');
    await openPlan(view, 'See treatment plan');
    expect(screen.getByRole('header', { name: 'Overwatering' })).toBeOnTheScreen();
    expect(screen.getByText(REJECTED)).toBeOnTheScreen();
  });

  // Answers "No" and closes the sheet while the answer is still being stored. Returns what stores it.
  async function rejectWithoutWaiting() {
    const realSaveFeedback = saveScan.saveFeedback;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const save = jest.spyOn(saveScan, 'saveFeedback').mockImplementationOnce(async (...args) => {
      await gate;
      return realSaveFeedback(...args);
    });
    await fireEvent.press(screen.getByRole('button', { name: "Doesn't look right?" }));
    await fireEvent.press(screen.getByRole('button', { name: 'No' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Something else' }));
    // 'click' is the same tap, but unlike press() it doesn't wait for the save to finish.
    await fireEvent(screen.getByRole('button', { name: 'Save my answer' }), 'click', {});
    expect(save).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    return () =>
      act(async () => {
        release();
        await save.mock.results[0].value;
      });
  }

  // PR #51 review: the save can finish after the answers changed what is on top.
  test('"No" marks the problem it was said about, even if the answers change before it is stored', async () => {
    const view = await reachResult();
    const store = await rejectWithoutWaiting();
    await editWatering('Every 2 weeks or less');
    await store();

    await openPlan(view, 'See treatment plan');
    expect(screen.getByRole('header', { name: 'Underwatering' })).toBeOnTheScreen();
    expect(screen.queryByText(REJECTED)).toBeNull();

    await back();
    await waitFor(() => expect(view).toHavePathname('/scan/result'));
    await editWatering('Every 2–3 days');
    await openPlan(view, 'See treatment plan');
    expect(screen.getByRole('header', { name: 'Overwatering' })).toBeOnTheScreen();
    expect(screen.getByText(REJECTED)).toBeOnTheScreen();
  });

  test('a plant saved after the answers moved on does not claim its problem was rejected', async () => {
    const view = await reachResult();
    await giveFeedback('No');
    await editWatering('Every 2 weeks or less');
    await fireEvent.press(screen.getByText('Save to My Plants'));
    await fireEvent.changeText(await screen.findByLabelText('Name'), 'Fern');
    await fireEvent.press(screen.getByRole('button', { name: 'Save plant' }));

    await waitFor(() => expect(view).toHavePathname('/plants'));
    const db = mockSqlite.db();
    const [{ id }] = await db.getAllAsync<{ id: string }>('SELECT id FROM plants', []);
    expect(await plantsRepo.getPlantPlan(db, id)).toMatchObject({
      candidate: { conditionId: 'underwatering' },
      rejected: false,
    });
  });

  // The save sheet can't be closed mid-save, so the tests below leave the result as a link would.
  async function saveWithoutWaiting() {
    const realSaveAsPlant = saveScan.saveAsPlant;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const save = jest.spyOn(saveScan, 'saveAsPlant').mockImplementationOnce(async (...args) => {
      await gate;
      return realSaveAsPlant(...args);
    });
    await fireEvent.press(screen.getByText('Save to My Plants'));
    await fireEvent.changeText(await screen.findByLabelText('Name'), 'Fern');
    await fireEvent(screen.getByRole('button', { name: 'Save plant' }), 'click', {});
    expect(save).toHaveBeenCalledTimes(1);
    return () =>
      act(async () => {
        release();
        await save.mock.results[0].value;
      });
  }

  // PR #53 review: going on mid-save could lose the plant, or leave My Plants out of date.
  test('nothing on the result can be left while a plant is being saved, then My Plants shows it', async () => {
    const view = await reachResult();
    const store = await saveWithoutWaiting();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeDisabled();
    for (const name of ['Close', 'Back', 'Retake photo', 'Edit answers']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    await androidBack.press();
    expect(view).toHavePathname('/scan/result');

    await store();
    await waitFor(() => expect(view).toHavePathname('/plants'));
    expect(await screen.findByText('Fern')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Diagnosis ready/ })).toBeNull();
  });

  test('a plant save that lands after Retake leaves the camera open', async () => {
    const view = await reachResult();
    const store = await saveWithoutWaiting();
    await act(async () => router.dismissTo('/scan'));
    await waitFor(() => expect(view).toHavePathname('/scan'));
    await store();
    expect(view).toHavePathname('/scan');
    expect(await mockSqlite.db().getAllAsync('SELECT id FROM plants', [])).toHaveLength(1);
  });

  test('a plant save that lands while the answers are edited closes the scan', async () => {
    const view = await reachResult();
    const store = await saveWithoutWaiting();
    await act(async () => router.push('/scan/questions'));
    await waitFor(() => expect(view).toHavePathname('/scan/questions'));
    await store();
    await waitFor(() => expect(view).toHavePathname('/plants'));
  });

  // PR #53 review: the reopened scan stays open when the first save lands, so it can be saved again.
  test('a scan reopened while it is being saved, then saved again, stays one plant', async () => {
    const view = await renderRouter('./src/app', { initialUrl: '/plants' });
    await screen.findByRole('header', { name: 'No plants yet' });
    const db = mockSqlite.db();
    await persistScan(
      db,
      {
        id: 's1',
        plantId: null,
        photoPath: 'photos/s1.jpg',
        diagnoserId: 'kindwise-v1',
        modelResult: KINDWISE.candidates,
        finalResult: KINDWISE.candidates,
        answers: { watering: 'water_2_3_days' },
        treatment: TREATMENT,
      },
      NOW,
    );
    fakeFs.put(`${DOCUMENT}/photos/s1.jpg`, { size: 90_000, width: 800, height: 600 });
    const open = async () => {
      await act(async () => router.push({ pathname: '/scan/resume', params: { id: 's1' } }));
      await screen.findByText('Most likely');
    };

    await open();
    const store = await saveWithoutWaiting();
    await act(async () => router.dismissTo('/plants'));
    await waitFor(() => expect(view).toHavePathname('/plants'));
    await open();
    await store();

    await fireEvent.press(screen.getByText('Save to My Plants'));
    await fireEvent.changeText(await screen.findByLabelText('Name'), 'Monty');
    await fireEvent.press(screen.getByRole('button', { name: 'Save plant' }));
    await waitFor(() => expect(view).toHavePathname('/plants'));

    const plants = await plantsRepo.listPlants(db);
    expect(plants.map((p) => p.name)).toEqual(['Monty']);
    expect(await plantsRepo.getPlantPlan(db, plants[0].id)).not.toBeNull();
  });

  test('a scan reopened from My Plants shows the day it was taken, not today', async () => {
    const view = await renderRouter('./src/app', { initialUrl: '/plants' });
    await screen.findByRole('header', { name: 'No plants yet' });
    await persistScan(
      mockSqlite.db(),
      {
        id: 's1',
        plantId: null,
        photoPath: 'photos/s1.jpg',
        diagnoserId: 'kindwise-v1',
        modelResult: KINDWISE.candidates,
        finalResult: KINDWISE.candidates,
        answers: { watering: 'water_2_3_days' },
        treatment: TREATMENT,
      },
      '2026-12-07T09:00:00.000Z',
    );
    fakeFs.put(`${DOCUMENT}/photos/s1.jpg`, { size: 90_000, width: 800, height: 600 });

    await act(async () => router.push({ pathname: '/scan/resume', params: { id: 's1' } }));
    await screen.findByText('Most likely');
    await openPlan(view, 'See treatment plan');

    // The phone's own date format: CI and devices differ.
    expect(screen.getByText(`From your scan on ${formatDay('2026-12-07T09:00:00.000Z')}`)).toBeOnTheScreen();
    expect(screen.queryByText(`From your scan on ${formatDay(new Date().toISOString())}`)).toBeNull();
  });

  test('a double tap on Back stops at the result', async () => {
    const view = await reachResult();
    await openPlan(view, 'See treatment plan');
    const button = screen.getByRole('button', { name: 'Back' });
    await act(async () => {
      fireEvent.press(button);
      fireEvent.press(button);
    });
    await waitFor(() => expect(view).toHavePathname('/scan/result'));
  });

  test('a double tap opens one plan, and it can be opened again after Back', async () => {
    const view = await reachResult();
    const button = screen.getByRole('button', { name: 'See treatment plan' });
    await act(async () => {
      fireEvent.press(button);
      fireEvent.press(button);
    });
    await waitFor(() => expect(view).toHavePathname('/scan/treatment'));
    await back();
    await waitFor(() => expect(view).toHavePathname('/scan/result'));

    await openPlan(view, 'See treatment plan');
  });
});

const NOW = '2026-12-07T09:00:00.000Z';

async function savePlant(id: string, scan: Partial<ScanInput> = {}) {
  const db = mockSqlite.db();
  await plantsRepo.insertPlant(db, { id, name: 'Turiya', room: 'Hall' }, NOW);
  await persistScan(
    db,
    {
      id: `scan-${id}`,
      plantId: id,
      photoPath: `photos/scan-${id}.jpg`,
      diagnoserId: 'kindwise-v1',
      modelResult: [{ ...KINDWISE.candidates[1], confidence: 0.8 }],
      finalResult: [{ ...KINDWISE.candidates[1], confidence: 0.8 }],
      answers: {},
      treatment: TREATMENT,
      ...scan,
    },
    NOW,
  );
}

async function openMyPlants() {
  const view = await renderRouter('./src/app', { initialUrl: '/plants' });
  await screen.findByRole('header', { name: 'No plants yet' });
  return view;
}

// Opens the app on My Plants, saves a plant and opens its plan.
async function openSaved(scan: Partial<ScanInput> = {}) {
  const view = await openMyPlants();
  await savePlant('p1', scan);
  await act(async () => router.push('/plant/p1'));
  await screen.findByText(/From your scan on/);
  return view;
}

describe('from a saved plant', () => {
  // treatment-protocols-v1: the ridge gourd case of 2026-12-19, with Kindwise's real notes.
  const NUTRIENT = {
    conditionId: null,
    confidence: 0.46,
    disease: disease('nd', 'nutrient deficiency'),
  };
  const ridgeGourd = (location: 'location_ground' | 'location_outdoor_pot') => ({
    modelResult: [NUTRIENT],
    finalResult: [NUTRIENT],
    answers: { location },
    treatment: { nd: KINDWISE_NOTES['nutrient deficiency'] },
  });

  test.each([false, true])('Today surfaces an unreadable log with another check-in present: %s', async (mixed) => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await openMyPlants();
    await savePlant('p1', ridgeGourd('location_ground'));
    const db = mockSqlite.db();
    await db.runAsync('UPDATE scans SET recovery = ? WHERE id = ?', ['{broken', 'scan-p1']);
    if (mixed) {
      await savePlant('p2', ridgeGourd('location_ground'));
      await db.runAsync('UPDATE plants SET name = ? WHERE id = ?', ['Fern', 'p2']);
      await plantsRepo.saveVisit(db, 'p2', 'scan-p2', null, 'wet', NOW);
    }
    await fireEvent.press(await screen.findByRole('tab', { name: 'Today' }));
    const unreadable = await screen.findByRole('button', { name: /Turiya.*couldn’t read/i });
    expect(announce).toHaveBeenCalledWith(
      (mixed ? 'Planned check-ins, 1. ' : '') + 'Couldn’t read 1 recovery log.',
    );
    expect(screen.queryByText('No check-ins planned')).toBeNull();
    if (mixed) expect(screen.getByRole('button', { name: /Fern.*check/i })).toBeOnTheScreen();
    await fireEvent.press(unreadable);
    expect(await screen.findByText(/couldn’t read this recovery log/i)).toBeOnTheScreen();
  });

  test('offline recovery starts on the saved gourd, survives navigation and stops on worsening', async () => {
    const network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    await openSaved(ridgeGourd('location_ground'));
    const tap = async (name: string | RegExp) =>
      fireEvent.press(await screen.findByRole('button', { name }));
    await tap('Stays wet or puddles form');
    expect(screen.getByText(/pause extra watering/i)).toBeOnTheScreen();
    expect(screen.queryByText(/Apply missing nutrients/)).toBeNull();
    await tap('I did this');
    await screen.findByText(/Next check/);
    await back();
    await fireEvent.press(await screen.findByRole('tab', { name: 'Today' }));
    await tap(/Turiya.*check/i);
    await tap('It’s getting worse');
    await tap('Save check-in');
    expect(await screen.findByText('Get a second opinion')).toBeOnTheScreen();
    expect(screen.queryByText('Chemical treatment')).toBeNull();
    await back();
    expect(await screen.findByText('No check-ins planned')).toBeOnTheScreen();
    expect(network).not.toHaveBeenCalled();
  });

  test('a failed entry can be retried, then the day 2 and 7 checks build one log', async () => {
    await openSaved(ridgeGourd('location_ground'));
    const tap = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
    const db = mockSqlite.db();
    const now = Date.now();
    await tap('Stays wet or puddles form');
    jest.spyOn(db, 'runAsync').mockRejectedValueOnce(new Error('disk'));
    await tap('I did this');
    expect(await screen.findByText(/Couldn’t save/)).toBeOnTheScreen();
    expect((await plantsRepo.getPlantPlan(db, 'p1'))?.recovery).toBeNull();
    await tap('I did this');
    const visit = async (days: number) => {
      await back();
      jest.setSystemTime(now + days * 86400000 + 60000);
      await act(async () => router.push('/plant/p1'));
      await screen.findByText('Check-in due');
    };
    await visit(2);
    await tap(/It’s improving/);
    await tap('Save check-in');
    await screen.findByText(/Next check/);
    await visit(7);
    await tap('No new damage, finish tracking');
    await tap('Save check-in');
    await screen.findByText('Tracking complete');
    await tap('View recovery log');
    expect(screen.getByText(/Stays wet or puddles form/)).toBeOnTheScreen();
    expect(screen.getByText(/It’s improving/)).toBeOnTheScreen();
    expect(await plantsRepo.scheduledChecks(db, new Date().toISOString())).toEqual([]);
  });

  test.each([true, false])('optional comparison never takes a picture, camera granted %s', async granted => {
    mockCamera.setPermission(granted ? 'granted' : 'denied', false);
    const network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    await openSaved(ridgeGourd('location_ground'));
    const tap = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));
    await tap('Stays wet or puddles form');
    await tap('I did this');
    expect(screen.queryByTestId('camera-view')).toBeNull();
    await tap('Compare with camera');
    if (granted) {
      await screen.findByTestId('camera-view');
      await tap('Show live view');
      await tap('Show original');
      expect(screen.getByLabelText('Original scan for comparison')).toBeOnTheScreen();
    } else {
      expect(await screen.findByText(/Camera access is off/)).toBeOnTheScreen();
      expect(screen.queryByTestId('camera-view')).toBeNull();
    }
    await tap('Close comparison');
    expect(screen.queryByTestId('camera-view')).toBeNull();
    if (granted) {
      await tap('Compare with camera');
      await screen.findByTestId('camera-view');
      await act(async () => router.push('/settings'));
      expect(screen.queryByTestId('camera-view')).toBeNull();
      await act(async () => router.back());
      expect(await screen.findByRole('button', { name: 'Compare with camera' })).toBeOnTheScreen();
      expect(screen.queryByTestId('camera-view')).toBeNull();
    }
    expect(screen.getByRole('button', { name: 'It’s getting worse' })).toBeOnTheScreen();
    expect(mockCamera.takePicture).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  test('in the ground: "Which nutrient?" with its source, and no replant or repot notes', async () => {
    await openSaved(ridgeGourd('location_ground'));
    expect(screen.getByRole('header', { name: 'Which nutrient?' })).toBeOnTheScreen();
    expect(
      screen.getByRole('link', { name: 'Source: RHS, Nutrient deficiencies. Opens in your browser.' }),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/Replant the plant/)).toBeNull();
    expect(screen.queryByText(/repotted/)).toBeNull();
    expect(screen.queryByText('Add manure or compost to the soil.')).toBeNull();
    expect(screen.getByText(/Dry or waterlogged roots/)).toBeOnTheScreen();
  });

  test('an unsure result in a pot checks drainage without recommending repotting or feeding', async () => {
    await openSaved(ridgeGourd('location_outdoor_pot'));
    await fireEvent.press(screen.getByRole('button', { name: 'Stays wet or puddles form' }));
    expect(screen.getByText(/Empty standing water from the saucer/)).toBeOnTheScreen();
    expect(screen.queryByText(/repotted/)).toBeNull();
  });

  test('another problem has no "Which nutrient?"', async () => {
    await openSaved({ answers: { location: 'location_ground' } });
    await showReference();
    expect(screen.queryByRole('header', { name: 'Which nutrient?' })).toBeNull();
    expect(screen.queryByText('Repot in fresh mix.')).toBeNull();
    expect(screen.getByText('Let the soil dry.')).toBeOnTheScreen();
  });

  test('shows the plant name, scan date and notes without using the network', async () => {
    const network = jest.spyOn(global, 'fetch').mockRejectedValue(new TypeError('offline'));
    const view = await openSaved();

    expect(view).toHavePathname('/plant/p1');
    expect(screen.getByRole('header', { name: 'Overwatering' })).toBeOnTheScreen();
    expect(screen.getByText('Turiya')).toBeOnTheScreen();
    await showReference();
    expect(screen.getByText('Repot in fresh mix.')).toBeOnTheScreen();
    expect(screen.queryByText("We're not sure yet")).toBeNull();
    expect(network).not.toHaveBeenCalled();

    await back();
    await waitFor(() => expect(view).toHavePathname('/plants'));

    await act(async () => router.push('/plant/p1'));
    await screen.findByText(/From your scan on/);
    await androidBack.press();
    await waitFor(() => expect(view).toHavePathname('/plants'));
  });

  test('a saved scan the user rejected says so and hides chemical', async () => {
    const view = await openMyPlants();
    await savePlant('p1');
    await replaceFeedback(
      mockSqlite.db(),
      { id: 'f1', scanId: 'scan-p1', verdict: 'no', userGuess: 'something_else' },
      NOW,
    );
    await act(async () => router.push('/plant/p1'));
    await screen.findByText("You said this diagnosis wasn't right.");
    expect(view).toHavePathname('/plant/p1');
    expect(screen.queryByText('Chemical treatment')).toBeNull();
  });

  test('a scan the model was unsure of says so', async () => {
    await openSaved({ modelResult: [{ ...KINDWISE.candidates[1], confidence: 0.3 }] });
    expect(screen.getByText("We're not sure yet")).toBeOnTheScreen();
  });

  test('a healthy plant has no care groups', async () => {
    await openSaved({ finalResult: [{ conditionId: 'healthy', confidence: 0.9 }] });
    expect(screen.getByRole('header', { name: 'Looks healthy' })).toBeOnTheScreen();
    expect(screen.getByText('Nothing to treat')).toBeOnTheScreen();
    expect(screen.queryByText('Repot in fresh mix.')).toBeNull();
  });

  test('a slow read is announced, a quick one is not', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await openSaved();
    expect(announce).not.toHaveBeenCalledWith('Opening your plant');

    await back();
    jest.spyOn(plantsRepo, 'getPlantPlan').mockReturnValue(new Promise(() => {}));
    await act(async () => router.push('/plant/p1'));
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Opening your plant'), {
      timeout: 3000,
    });
  });

  test('a read that fails offers Try again, which works', async () => {
    const view = await openMyPlants();
    await savePlant('p1');
    const db = mockSqlite.db();
    jest
      .spyOn(db, 'getFirstAsync')
      .mockRejectedValueOnce(new Error('disk'))
      .mockRejectedValueOnce(new Error('disk'));
    // iOS has no live regions, so each failure has to be announced.
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    announce.mockClear();
    await act(async () => router.push('/plant/p1'));

    expect(await screen.findByText("Couldn't open this plant")).toBeOnTheScreen();
    await waitFor(() => expect(announce).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(announce).toHaveBeenCalledTimes(2));
    expect(announce).toHaveBeenLastCalledWith("Couldn't open this plant");
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await showReference();
    expect(await screen.findByText('Repot in fresh mix.')).toBeOnTheScreen();
    await back();
    await waitFor(() => expect(view).toHavePathname('/plants'));
  });

  test.each([
    ['an unknown id', 'nope'],
    ['a removed plant', 'p1'],
  ])('%s goes to My Plants', async (_case, id) => {
    const view = await openMyPlants();
    await savePlant('p1');
    await mockSqlite.db().runAsync('UPDATE plants SET deleted_at = ?', [NOW]);
    await act(async () => router.push(`/plant/${id}`));
    await waitFor(() => expect(view).toHavePathname('/plants'));
  });

  test('Android Back on a cold link goes to My Plants, not out of the app', async () => {
    // Nothing can be saved before the app opens, so the read is answered directly.
    jest.spyOn(plantsRepo, 'getPlantPlan').mockResolvedValue({
      scanId: 's1',
      recovery: null,
      name: 'Turiya',
      photoPath: 'photos/a.jpg',
      scannedAt: NOW,
      diagnoserId: 'kindwise-v1',
      candidate: KINDWISE.candidates[1],
      treatment: TREATMENT,
      unsure: false,
      rejected: false,
    });
    const view = await renderRouter('./src/app', { initialUrl: '/plant/p1' });
    await screen.findByText(/From your scan on/);
    expect(view).toHavePathname('/plant/p1');

    await androidBack.press();
    await waitFor(() => expect(view).toHavePathname('/plants'));
  });

  test('a link to a plant before onboarding lands on onboarding', async () => {
    mockKvStore.values = new Map();
    const view = await renderRouter('./src/app', { initialUrl: '/plant/p1' });
    await waitFor(() => expect(view).toHavePathname('/onboarding'));
  });
});
