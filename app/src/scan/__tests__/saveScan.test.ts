import type { Diagnosis } from '@/diagnosis/types';
import { migrate } from '@/storage/migrations';
import { getPlantPlan, listPlants, savePlantVisit, scheduledChecks } from '@/storage/plantsRepo';
import { getScan, persistScan } from '@/storage/scansRepo';
import { CACHE, DOCUMENT, fakeFs } from '@/testing/fileSystemFake';
import { createTestDb, type TestDb } from '@/testing/sqljs';

import { discardUnsavedScan, saveAsPlant, saveFeedback, storeAnswers } from '../saveScan';
import type { ScanState } from '../session';

jest.mock('@/backend/diagnose', () => ({ confirmDiagnose: jest.fn(async () => {}) }));

const NOW = '2026-10-24T10:00:00.000Z';
const diagnosis: Diagnosis = {
  diagnoserId: 'fake-v1',
  candidates: [
    { conditionId: 'underwatering', confidence: 0.45 },
    { conditionId: 'overwatering', confidence: 0.35 },
    { conditionId: 'low_light', confidence: 0.1 },
  ],
};
const result: Diagnosis = {
  diagnoserId: 'fake-v1',
  candidates: [
    { conditionId: 'overwatering', confidence: 0.55 },
    { conditionId: 'underwatering', confidence: 0.25 },
    { conditionId: 'low_light', confidence: 0.1 },
  ],
};

const tempPhoto = `${CACHE}/scans/scan-1.jpg`;
const storedPhoto = `${DOCUMENT}/photos/scan-1.jpg`;

const state = (overrides: Partial<ScanState> = {}): ScanState => ({
  scanId: 'scan-1',
  sourceUri: null,
  photo: { uri: tempPhoto, width: 800, height: 600, sizeBytes: 90_000 },
  diagnosis,
  answers: { watering: 'water_2_3_days' },
  result,
  persisted: false,
  photoStored: false,
  stage: 'none',
  ...overrides,
});

const count = async (db: TestDb, table: string) =>
  (await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, []))!.n;

// Makes the next INSERT into `table` fail, as a full disk would.
async function failNextInsertInto(db: TestDb, table: string) {
  await db.execAsync(
    `CREATE TEMP TRIGGER fail_once BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'disk full'); END;`,
  );
}

let db: TestDb;
let ids: number;
const options = () => ({ now: () => NOW, newId: () => `id-${++ids}` });

beforeEach(async () => {
  db = await createTestDb();
  await migrate(db);
  fakeFs.put(tempPhoto, { size: 90_000, width: 800, height: 600 });
  ids = 0;
});

const BEFORE_MIDNIGHT = '2026-12-24T23:59:00.000Z';
const AFTER_MIDNIGHT = '2026-12-25T00:01:00.000Z';

test('a direct save after midnight preserves the scan time', async () => {
  await saveAsPlant(db, state({ scannedAt: BEFORE_MIDNIGHT }), { name: 'Fern', room: null }, {
    ...options(), now: () => AFTER_MIDNIGHT,
  });
  expect((await getScan(db, 'scan-1'))?.createdAt).toBe(BEFORE_MIDNIGHT);
  const row = await db.getFirstAsync<{ updated_at: string }>('SELECT updated_at FROM scans WHERE id = ?', ['scan-1']);
  expect(row?.updated_at).toBe(AFTER_MIDNIGHT);
});

test('a pending scan persisted after midnight resumes and saves with its original time', async () => {
  const { beginPendingScan } = jest.requireActual('../saveScan') as typeof import('../saveScan');
  const scan = state({ scannedAt: BEFORE_MIDNIGHT });
  if (!scan.photo) throw new Error('Missing test photo');
  const saveOptions = { ...options(), now: () => AFTER_MIDNIGHT, scannedAt: scan.scannedAt };
  await beginPendingScan(db, scan.scanId, 'kindwise-v1', scan.photo, saveOptions);
  expect((await getScan(db, scan.scanId))?.createdAt).toBe(BEFORE_MIDNIGHT);
  await saveAsPlant(db, scan, { name: 'Fern', room: null }, saveOptions);
  expect((await getScan(db, scan.scanId))?.createdAt).toBe(BEFORE_MIDNIGHT);
});

// PR #52 break-test: the user can go on while a "No" is still being stored.
describe('while a "No" is still being stored', () => {
  const no = { verdict: 'no', userGuess: 'something_else' } as const;
  // The answers now put underwatering on top; the session hasn't heard of the "No" yet.
  const edited = () => state({ answers: { watering: 'water_2_weeks' }, result: diagnosis });
  const marked = async () =>
    (await getScan(db, 'scan-1'))?.diagnosis?.candidates.filter((c) => c.rejected).map((c) => c.conditionId);

  test('answers edited meanwhile are kept, even when that "No" makes the row', async () => {
    const saving = saveFeedback(db, state(), no, options());
    await storeAnswers(db, 'scan-1', { watering: 'water_2_weeks' }, null);
    await saving;
    expect((await getScan(db, 'scan-1'))?.answers).toEqual({ watering: 'water_2_weeks' });
  });

  test('a plant saved meanwhile keeps the "No" on its own problem', async () => {
    const saving = saveFeedback(db, state(), no, options());
    const { plantId } = await saveAsPlant(db, edited(), { name: 'Fern', room: null }, options());
    await saving;
    expect(await getPlantPlan(db, plantId)).toMatchObject({
      candidate: { conditionId: 'underwatering' },
      rejected: false,
    });
    expect(await marked()).toEqual(['overwatering']);
  });

  test('a second "No", about another problem, keeps the first', async () => {
    const first = saveFeedback(db, state(), no, options());
    await saveFeedback(db, edited(), no, options());
    await first;
    expect(await marked()).toEqual(['underwatering', 'overwatering']);
  });

  test('a "Yes" right after it clears it', async () => {
    const first = saveFeedback(db, state(), no, options());
    await saveFeedback(db, state(), { verdict: 'yes', userGuess: null }, options());
    await first;
    expect(await marked()).toEqual([]);
  });
});

test('the first care entry and the new plant commit together or both roll back', async () => {
  const real = { ...result, diagnoserId: 'kindwise-v1', candidates: [{ conditionId: 'overwatering' as const, confidence: 0.8 }] };
  const current = state({ diagnosis: real, result: real });
  await db.execAsync("CREATE TEMP TRIGGER fail_log BEFORE UPDATE OF recovery ON scans BEGIN SELECT RAISE(ABORT, 'full'); END;");
  await expect(saveAsPlant(db, current, { name: 'Fern', room: null }, {
    ...options(), firstVisit: { choice: 'wet', confirmedAt: NOW },
  })).rejects.toThrow(/full/);
  expect(await count(db, 'plants')).toBe(0);
  expect(await count(db, 'scans')).toBe(0);
  expect(fakeFs.has(storedPhoto)).toBe(false);
});

test('a standalone check-in survives rollback of an unrelated scan removal', async () => {
  const real = { ...result, diagnoserId: 'kindwise-v1' };
  const { plantId } = await saveAsPlant(db, state({ diagnosis: real, result: real }),
    { name: 'Fern', room: null }, options());
  let entered = () => {};
  let release = () => {};
  const inTransaction = new Promise<void>((resolve) => { entered = resolve; });
  const finish = new Promise<void>((resolve) => { release = resolve; });
  const transaction = db.withTransactionAsync.bind(db);
  const stub = jest.spyOn(db, 'withTransactionAsync').mockImplementationOnce(
    (task) => transaction(async () => {
      await task();
      entered();
      await finish;
      throw new Error('disk full');
    }),
  );
  const removal = expect(discardUnsavedScan(db, 'unrelated', options())).rejects.toThrow('disk full');
  try {
    await inTransaction;
    const checkIn = savePlantVisit(db, plantId, 'scan-1', null, 'wet', NOW);
    expect((await getPlantPlan(db, plantId))?.recovery).toBeNull();
    release();
    await removal;
    const journal = await checkIn;
    expect((await getPlantPlan(db, plantId))?.recovery).toBe(journal);
  } finally {
    release();
    stub.mockRestore();
  }
});

test('saving a plant stores the photo, the plant and its scan', async () => {
  const out = await saveAsPlant(db, state(), { name: 'Fern', room: 'Kitchen' }, options());
  expect(out).toEqual({ plantId: 'id-1', photoStored: true, persisted: true });
  expect(fakeFs.has(storedPhoto)).toBe(true);
  expect(await listPlants(db)).toEqual([
    expect.objectContaining({
      id: 'id-1',
      name: 'Fern',
      room: 'Kitchen',
      photoPath: 'photos/scan-1.jpg',
    }),
  ]);
});

test('the name and room are trimmed, and a blank room is stored as none', async () => {
  await saveAsPlant(db, state(), { name: '  Fern  ', room: '   ' }, options());
  expect((await listPlants(db))[0]).toMatchObject({ name: 'Fern', room: null });
});

test('an invalid name is refused before anything is written', async () => {
  await expect(saveAsPlant(db, state(), { name: '   ', room: null }, options())).rejects.toThrow(
    /name/i,
  );
  expect(fakeFs.has(storedPhoto)).toBe(false);
  expect(await count(db, 'plants')).toBe(0);
});

test('a scan without a photo or result cannot be saved', async () => {
  await expect(
    saveAsPlant(db, state({ photo: null }), { name: 'Fern', room: null }, options()),
  ).rejects.toThrow();
  await expect(
    saveAsPlant(db, state({ result: null }), { name: 'Fern', room: null }, options()),
  ).rejects.toThrow();
});

test('a failed insert deletes the photo copy it made and leaves no rows', async () => {
  await failNextInsertInto(db, 'scans');
  await expect(saveAsPlant(db, state(), { name: 'Fern', room: null }, options())).rejects.toThrow(
    'disk full',
  );
  expect(fakeFs.has(storedPhoto)).toBe(false);
  expect(await count(db, 'plants')).toBe(0);
  expect(await count(db, 'scans')).toBe(0);
});

test('feedback stores the photo, the scan and the answer', async () => {
  const out = await saveFeedback(db, state(), { verdict: 'no', userGuess: 'root_rot' }, options());
  expect(out).toEqual({ photoStored: true, persisted: true });
  expect(fakeFs.has(storedPhoto)).toBe(true);
  expect(await count(db, 'scans')).toBe(1);
  expect(await db.getAllAsync('SELECT verdict, user_guess FROM scan_feedback', [])).toEqual([
    { verdict: 'no', user_guess: 'root_rot' },
  ]);
});

test('feedback first, then a failing save: the photo the feedback scan uses survives', async () => {
  await saveFeedback(db, state(), { verdict: 'yes', userGuess: null }, options());
  await failNextInsertInto(db, 'plants');
  await expect(
    saveAsPlant(
      db,
      state({ persisted: true, photoStored: true }),
      { name: 'Fern', room: null },
      options(),
    ),
  ).rejects.toThrow('disk full');
  expect(fakeFs.has(storedPhoto)).toBe(true);
  expect(await db.getAllAsync('SELECT photo_path, plant_id FROM scans', [])).toEqual([
    { photo_path: 'photos/scan-1.jpg', plant_id: null },
  ]);
});

test('feedback, then changed answers, then save: one scan with the new answers and the plant', async () => {
  await saveFeedback(db, state(), { verdict: 'not_sure', userGuess: null }, options());
  const changed = state({
    persisted: true,
    photoStored: true,
    answers: { watering: 'water_2_weeks' },
    result: {
      diagnoserId: 'fake-v1',
      candidates: [{ conditionId: 'underwatering', confidence: 0.6 }],
    },
  });
  const { plantId } = await saveAsPlant(db, changed, { name: 'Fern', room: null }, options());
  const rows = await db.getAllAsync<{ answers: string; plant_id: string }>(
    'SELECT answers, plant_id FROM scans',
    [],
  );
  expect(rows).toHaveLength(1);
  expect(JSON.parse(rows[0].answers)).toEqual({ watering: 'water_2_weeks' });
  expect(rows[0].plant_id).toBe(plantId);
});

// PR #53 review: a scan reopened from My Plants while its first save was still running could be saved
// again. The scan moved to a second plant and the first lost its diagnosis.
describe('saving one scan as a plant twice', () => {
  const fern = { name: 'Fern', room: 'Kitchen' };
  const monty = { name: 'Monty', room: 'Office' };
  const careScan = () => {
    const real = { ...result, diagnoserId: 'kindwise-v1' };
    return state({
      diagnosis: real,
      result: real,
      answers: { location: 'location_indoor_pot' },
    });
  };
  const careSaveOptions = () => ({
    ...options(),
    firstVisit: { choice: 'wet', confirmedAt: NOW },
  });

  test('resaving with edited answers keeps the original journal and scheduled check readable', async () => {
    const original = careScan();
    const { plantId } = await saveAsPlant(db, original, fern, careSaveOptions());
    const journal = (await getPlantPlan(db, plantId))?.recovery;
    expect(journal).toEqual(expect.any(String));
    const edited = { ...original, answers: { location: 'location_ground' } } satisfies ScanState;
    expect((await saveAsPlant(db, edited, monty, options())).plantId).toBe(plantId);
    expect(await listPlants(db)).toEqual([expect.objectContaining({ id: plantId, ...monty })]);
    expect(await getPlantPlan(db, plantId)).toMatchObject({
      location: 'location_indoor_pot',
      recovery: journal,
    });
    expect(await scheduledChecks(db, NOW)).toEqual([
      expect.objectContaining({ id: plantId, name: monty.name, dueAt: '2026-10-26T10:00:00.000Z' }),
    ]);
  });

  test('saving the same first action twice keeps one plant and the first confirmation time', async () => {
    const original = careScan();
    const [first, retry] = await Promise.all([
      saveAsPlant(db, original, fern, careSaveOptions()),
      saveAsPlant(db, original, monty, {
        ...options(),
        firstVisit: { choice: 'wet', confirmedAt: '2026-10-24T11:00:00.000Z' },
      }),
    ]);
    expect(retry.plantId).toBe(first.plantId);
    expect(await listPlants(db)).toEqual([expect.objectContaining({ id: first.plantId, ...monty })]);
    const plan = await getPlantPlan(db, first.plantId);
    expect(JSON.parse(plan?.recovery ?? '{}')).toMatchObject({
      events: [{ id: 'wet', at: NOW }],
    });
    expect(await scheduledChecks(db, NOW)).toEqual([
      expect.objectContaining({ id: first.plantId, dueAt: '2026-10-26T10:00:00.000Z' }),
    ]);
  });

  test('feedback from a reopened scan marks the shown problem without overwriting recovery context', async () => {
    const original = careScan();
    const { plantId } = await saveAsPlant(db, original, fern, careSaveOptions());
    const edited = {
      ...original,
      answers: { location: 'location_ground' },
      result: { ...diagnosis, diagnoserId: 'kindwise-v1' },
    } satisfies ScanState;
    await saveFeedback(db, edited, { verdict: 'no', userGuess: 'something_else' }, options());
    expect(await getPlantPlan(db, plantId)).toMatchObject({
      location: 'location_indoor_pot',
      candidate: { conditionId: 'overwatering' },
      rejected: false,
    });
    expect((await getScan(db, original.scanId))?.diagnosis?.candidates).toContainEqual(
      expect.objectContaining({ conditionId: 'underwatering', rejected: true }),
    );
    expect(await scheduledChecks(db, NOW)).toEqual([
      expect.objectContaining({ id: plantId, dueAt: '2026-10-26T10:00:00.000Z' }),
    ]);
  });

  test('keeps one plant, with the last name and room and its diagnosis', async () => {
    const [first, second] = await Promise.all([
      saveAsPlant(db, state(), fern, options()),
      saveAsPlant(db, state(), monty, options()),
    ]);
    expect(second.plantId).toBe(first.plantId);
    expect(await listPlants(db)).toEqual([
      expect.objectContaining({ id: first.plantId, ...monty, createdAt: NOW }),
    ]);
    expect(await getPlantPlan(db, first.plantId)).toMatchObject({
      name: 'Monty',
      candidate: { conditionId: 'overwatering' },
    });
  });

  test('a second save that fails leaves the plant as it was', async () => {
    const { plantId } = await saveAsPlant(db, state(), fern, options());
    await db.execAsync(
      "CREATE TEMP TRIGGER fail_once BEFORE UPDATE ON scans BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
    );
    await expect(saveAsPlant(db, state(), monty, options())).rejects.toThrow('disk full');
    expect(await listPlants(db)).toEqual([expect.objectContaining({ id: plantId, ...fern })]);
    expect(fakeFs.has(storedPhoto)).toBe(true);
  });

  test('a removed plant is not brought back: the scan gets a new one', async () => {
    const { plantId } = await saveAsPlant(db, state(), fern, options());
    await db.runAsync('UPDATE plants SET deleted_at = ? WHERE id = ?', [NOW, plantId]);
    const again = await saveAsPlant(db, state(), monty, options());
    expect(again.plantId).not.toBe(plantId);
    expect(await listPlants(db)).toEqual([expect.objectContaining({ id: again.plantId, ...monty })]);
  });

  test('another scan still gets its own plant, even with the same name', async () => {
    const uri = `${CACHE}/scans/scan-2.jpg`;
    fakeFs.put(uri, { size: 90_000, width: 800, height: 600 });
    const other = state({ scanId: 'scan-2', photo: { uri, width: 800, height: 600, sizeBytes: 90_000 } });
    await saveAsPlant(db, state(), fern, options());
    await saveAsPlant(db, other, fern, options());
    expect(await listPlants(db)).toHaveLength(2);
  });
});

test('a failed feedback save deletes the copy it made', async () => {
  await failNextInsertInto(db, 'scan_feedback');
  await expect(
    saveFeedback(db, state(), { verdict: 'yes', userGuess: null }, options()),
  ).rejects.toThrow('disk full');
  expect(fakeFs.has(storedPhoto)).toBe(false);
  expect(await count(db, 'scans')).toBe(0);
});

test('a failed photo copy writes nothing to the database', async () => {
  fakeFs.failNext('copy');
  await expect(saveAsPlant(db, state(), { name: 'Fern', room: null }, options())).rejects.toThrow(
    'copy failed',
  );
  expect(await count(db, 'plants')).toBe(0);
});

test('overlapping saves serialize so feedback and plant save do not collide and keep the photo', async () => {
  const p1 = saveFeedback(db, state(), { verdict: 'yes', userGuess: null }, options());
  const p2 = saveAsPlant(db, state(), { name: 'Fern', room: null }, options());
  await Promise.all([p1, p2]);
  expect(fakeFs.has(storedPhoto)).toBe(true);
  expect(await count(db, 'plants')).toBe(1);
  expect(await count(db, 'scans')).toBe(1);
});

test('error cleanup never deletes a photo that a stored scan row still references', async () => {
  await persistScan(
    db,
    {
      id: 'existing-scan',
      plantId: 'p1',
      photoPath: 'photos/scan-1.jpg',
      diagnoserId: 'fake-v1',
      modelResult: [],
      answers: {},
      finalResult: [],
    },
    NOW,
  );
  await failNextInsertInto(db, 'scans');
  await expect(
    saveFeedback(db, state(), { verdict: 'yes', userGuess: null }, options()),
  ).rejects.toThrow('disk full');
  expect(fakeFs.has(storedPhoto)).toBe(true);
});

test('overlapping saves on two different scans serialize through one queue and keep both photos', async () => {
  const scan2Id = 'scan-2';
  const tempPhoto2 = `${CACHE}/scans/${scan2Id}.jpg`;
  const storedPhoto2 = `${DOCUMENT}/photos/${scan2Id}.jpg`;
  fakeFs.put(tempPhoto2, { size: 10_000, width: 800, height: 600 });
  const scan2State = state({
    scanId: scan2Id,
    photo: { uri: tempPhoto2, width: 800, height: 600, sizeBytes: 10_000 },
  });

  const [r1, r2] = await Promise.allSettled([
    saveFeedback(db, state(), { verdict: 'yes', userGuess: null }, options()),
    saveAsPlant(db, scan2State, { name: 'Monstera', room: null }, options()),
  ]);

  expect(r1.status).toBe('fulfilled');
  expect(r2.status).toBe('fulfilled');
  expect(fakeFs.has(storedPhoto)).toBe(true);
  expect(fakeFs.has(storedPhoto2)).toBe(true);
  expect(await count(db, 'scans')).toBe(2);
  expect(await count(db, 'plants')).toBe(1);
});

test('a failed save does not block subsequent saves in the queue', async () => {
  await failNextInsertInto(db, 'scans');
  await expect(saveFeedback(db, state(), { verdict: 'yes', userGuess: null }, options())).rejects.toThrow(
    'disk full',
  );
  await db.execAsync('DROP TRIGGER fail_once;');

  const scan2Id = 'scan-2';
  const tempPhoto2 = `${CACHE}/scans/${scan2Id}.jpg`;
  const storedPhoto2 = `${DOCUMENT}/photos/${scan2Id}.jpg`;
  fakeFs.put(tempPhoto2, { size: 10_000, width: 800, height: 600 });
  const scan2State = state({
    scanId: scan2Id,
    photo: { uri: tempPhoto2, width: 800, height: 600, sizeBytes: 10_000 },
  });

  const res = await saveAsPlant(db, scan2State, { name: 'Monstera', room: null }, options());
  expect(res.persisted).toBe(true);
  expect(fakeFs.has(storedPhoto2)).toBe(true);
  expect(await count(db, 'plants')).toBe(1);
});

test('a concurrent failed save does not block subsequent saves in the queue', async () => {
  await db.execAsync(
    "CREATE TEMP TRIGGER fail_scan1 BEFORE INSERT ON scans WHEN NEW.id = 'scan-1' BEGIN SELECT RAISE(ABORT, 'scan 1 failed'); END;",
  );

  const scan2Id = 'scan-2';
  const tempPhoto2 = `${CACHE}/scans/${scan2Id}.jpg`;
  const storedPhoto2 = `${DOCUMENT}/photos/${scan2Id}.jpg`;
  fakeFs.put(tempPhoto2, { size: 10_000, width: 800, height: 600 });
  const scan2State = state({
    scanId: scan2Id,
    photo: { uri: tempPhoto2, width: 800, height: 600, sizeBytes: 10_000 },
  });

  const [r1, r2] = await Promise.allSettled([
    saveFeedback(db, state(), { verdict: 'yes', userGuess: null }, options()),
    saveAsPlant(db, scan2State, { name: 'Monstera', room: null }, options()),
  ]);

  expect(r1.status).toBe('rejected');
  expect(r2.status).toBe('fulfilled');
  expect(fakeFs.has(storedPhoto2)).toBe(true);
  expect(await count(db, 'plants')).toBe(1);
});



// ---- kindwise-diagnosis: the row and photo exist before the photo is sent (plan D5) ----

describe('pending scans', () => {
  const { beginPendingScan, markScanReady, discardUnsavedScan } = jest.requireActual('../saveScan') as typeof import('../saveScan');
  const mockConfirm = jest.requireMock('@/backend/diagnose').confirmDiagnose as jest.Mock;
  const kw: Diagnosis = {
    diagnoserId: 'kindwise-v1',
    candidates: [{ conditionId: 'overwatering', confidence: 0.64, disease: { id: 'd1', name: 'water excess', commonNames: [], description: null } }],
    species: [{ name: 'Monstera deliciosa', commonNames: ['Swiss cheese plant'], probability: 0.91 }],
    question: { text: 'Wet?', yes: { id: 'd1', name: 'water excess' }, no: { id: 'd2', name: 'fungi' } },
    treatment: { d1: { prevention: ['Dry out.'], biological: [], chemical: [] } },
  };
  const photo = { uri: tempPhoto, width: 800, height: 600, sizeBytes: 90_000 };
  const pendingState = () => state({ diagnosis: null, result: null, persisted: true, photoStored: true, stage: 'pending' });

  beforeEach(() => mockConfirm.mockClear());

  test('begin stores the photo and a pending row', async () => {
    await beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options());
    expect(fakeFs.has(storedPhoto)).toBe(true);
    expect(await db.getFirstAsync('SELECT status, photo_path FROM scans', [])).toEqual({ status: 'pending', photo_path: 'photos/scan-1.jpg' });
  });

  test('begin twice (Try again) keeps one row and one photo', async () => {
    await beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options());
    await beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options());
    expect(await count(db, 'scans')).toBe(1);
  });

  test('claim fills a missing owner and never replaces one (review round 2 #3)', async () => {
    const { claimPendingScan } = jest.requireActual('../saveScan') as typeof import('../saveScan');
    await beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options());
    expect(await db.getFirstAsync('SELECT owner_id FROM scans', [])).toEqual({ owner_id: null });
    await claimPendingScan(db, 'scan-1', 'u-1');
    await claimPendingScan(db, 'scan-1', 'u-2');
    expect(await db.getFirstAsync('SELECT owner_id FROM scans', [])).toEqual({ owner_id: 'u-1' });
  });

  test('a failed row insert deletes the photo copy it made', async () => {
    await failNextInsertInto(db, 'scans');
    await expect(beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options())).rejects.toThrow();
    expect(fakeFs.has(storedPhoto)).toBe(false);
  });

  test('ready stores the result, then tells the server it can delete its copy', async () => {
    await beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options());
    await markScanReady(db, 'scan-1', kw, options());
    expect(await db.getFirstAsync('SELECT status FROM scans', [])).toEqual({ status: 'ready' });
    expect(mockConfirm).toHaveBeenCalledWith('scan-1');
  });

  test('ready that cannot be written does not confirm (the server keeps its copy for GET)', async () => {
    await beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options());
    await db.execAsync("CREATE TEMP TRIGGER fail_upd BEFORE UPDATE ON scans BEGIN SELECT RAISE(ABORT, 'disk full'); END;");
    await expect(markScanReady(db, 'scan-1', kw, options())).rejects.toThrow();
    expect(mockConfirm).not.toHaveBeenCalled();
  });

  test('discard removes the unsaved row and its stored photo', async () => {
    await beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options());
    await discardUnsavedScan(db, 'scan-1', options());
    expect(fakeFs.has(storedPhoto)).toBe(false);
    expect(await db.getFirstAsync('SELECT deleted_at FROM scans', [])).toEqual({ deleted_at: NOW });
  });

  test('saving a ready Kindwise scan keeps species and treatment and stores the question answer', async () => {
    await beginPendingScan(db, 'scan-1', 'kindwise-v1', photo, options());
    await markScanReady(db, 'scan-1', kw, options());
    await saveAsPlant(db, { ...pendingState(), stage: 'ready', diagnosis: kw, result: kw, questionAnswer: 'yes' }, { name: 'Monty', room: null }, options());
    const row = await db.getFirstAsync<Record<string, string>>('SELECT status, question_answer, species, treatment FROM scans', []);
    expect(row).toMatchObject({ status: 'done', question_answer: 'yes' });
    expect(JSON.parse(row!.species)[0].name).toBe('Monstera deliciosa');
    expect(JSON.parse(row!.treatment).d1.prevention).toEqual(['Dry out.']);
    expect(await count(db, 'scans')).toBe(1);
    // The stored photo the pending row used is the plant's photo now.
    expect(fakeFs.has(storedPhoto)).toBe(true);
  });
});
