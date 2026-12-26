import * as fc from 'fast-check';

import { createTestDb, type TestDb } from '@/testing/sqljs';

import { migrate } from '../migrations';
import {
  getPlantPlan,
  insertPlant,
  listPlants,
  listRooms,
  listUnfinishedScans,
  saveVisit,
  scheduledChecks,
} from '../plantsRepo';
import {
  discardScan,
  insertPendingScan,
  markReady,
  persistScan,
  replaceFeedback,
  type ScanInput,
} from '../scansRepo';

const at = (minute: number) => `2026-10-24T10:${String(minute).padStart(2, '0')}:00.000Z`;

const scanFor = (plantId: string, id: string, overrides: Partial<ScanInput> = {}): ScanInput => ({
  id,
  plantId,
  photoPath: `photos/${id}.jpg`,
  diagnoserId: 'fake-v1',
  modelResult: [{ conditionId: 'overwatering', confidence: 0.8 }],
  answers: {},
  finalResult: [{ conditionId: 'overwatering', confidence: 0.8 }],
  ...overrides,
});

let db: TestDb;
beforeEach(async () => {
  db = await createTestDb();
  await migrate(db);
});

test('a saved plant is listed with its scan photo and diagnosis', async () => {
  await insertPlant(db, { id: 'p1', name: 'Fern', room: 'Kitchen' }, at(0));
  await persistScan(db, scanFor('p1', 's1'), at(0));
  expect(await listPlants(db)).toEqual([
    {
      id: 'p1',
      name: 'Fern',
      room: 'Kitchen',
      createdAt: at(0),
      photoPath: 'photos/s1.jpg',
      candidate: { conditionId: 'overwatering', confidence: 0.8 },
      diagnoserId: 'fake-v1',
    },
  ]);
});

test('newest plant first, ties broken by id', async () => {
  await insertPlant(db, { id: 'a', name: 'Old', room: null }, at(1));
  await insertPlant(db, { id: 'b', name: 'Tie B', room: null }, at(5));
  await insertPlant(db, { id: 'c', name: 'Tie C', room: null }, at(5));
  expect((await listPlants(db)).map((p) => p.id)).toEqual(['c', 'b', 'a']);
});

test('concurrent check-ins are saved once and old or removed scans leave Today', async () => {
  const scan = scanFor('p1', 's1', { diagnoserId: 'kindwise-v1' });
  await insertPlant(db, { id: 'p1', name: 'Fern', room: null }, at(0));
  await persistScan(db, scan, at(1));
  const save = () => saveVisit(db, 'p1', 's1', null, 'wet', at(2));
  const results = await Promise.allSettled([save(), save()]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(await scheduledChecks(db, at(3))).toHaveLength(1);
  const previous = (await getPlantPlan(db, 'p1'))?.recovery ?? null;
  await persistScan(db, { ...scan, id: 's2' }, at(4));
  expect(await scheduledChecks(db, at(5))).toEqual([]);
  await expect(saveVisit(db, 'p1', 's1', previous, 'worse', at(6))).rejects.toThrow();
  await saveVisit(db, 'p1', 's2', null, 'dry', at(6));
  await db.runAsync('UPDATE plants SET deleted_at = ? WHERE id = ?', [at(7), 'p1']);
  expect(await scheduledChecks(db, at(8))).toEqual([]);
});

test('a journal on a rejected diagnosis does not appear as unreadable on Today', async () => {
  const scan = scanFor('p1', 's1', { diagnoserId: 'kindwise-v1' });
  await insertPlant(db, { id: 'p1', name: 'Fern', room: null }, at(0));
  await persistScan(db, scan, at(1));
  await saveVisit(db, 'p1', 's1', null, 'wet', at(2));
  await persistScan(db, {
    ...scan,
    finalResult: [{ conditionId: 'overwatering', confidence: 0.8, rejected: true }],
  }, at(3));
  expect(await scheduledChecks(db, at(4))).toEqual([]);
});

test('shows the latest scan of a plant', async () => {
  await insertPlant(db, { id: 'p1', name: 'Fern', room: null }, at(0));
  await persistScan(db, scanFor('p1', 's1'), at(1));
  await persistScan(
    db,
    scanFor('p1', 's2', { finalResult: [{ conditionId: 'sunburn', confidence: 0.7 }] }),
    at(2),
  );
  const [plant] = await listPlants(db);
  expect(plant).toMatchObject({ photoPath: 'photos/s2.jpg', candidate: { conditionId: 'sunburn' } });
});

test('soft-deleted plants and scans are left out', async () => {
  await insertPlant(db, { id: 'p1', name: 'Gone', room: 'Hall' }, at(0));
  await insertPlant(db, { id: 'p2', name: 'Here', room: null }, at(1));
  await persistScan(db, scanFor('p2', 's1'), at(1));
  await persistScan(
    db,
    scanFor('p2', 's2', { finalResult: [{ conditionId: 'sunburn', confidence: 0.7 }] }),
    at(2),
  );
  await db.runAsync('UPDATE plants SET deleted_at = ? WHERE id = ?', [at(3), 'p1']);
  await db.runAsync('UPDATE scans SET deleted_at = ? WHERE id = ?', [at(3), 's2']);
  const plants = await listPlants(db);
  expect(plants.map((p) => p.id)).toEqual(['p2']);
  expect(plants[0].candidate?.conditionId).toBe('overwatering');
  expect(await listRooms(db)).toEqual([]);
});

test('a plant with a corrupt stored result still shows, without a diagnosis', async () => {
  await insertPlant(db, { id: 'p1', name: 'Fern', room: null }, at(0));
  await persistScan(db, scanFor('p1', 's1'), at(0));
  await db.runAsync('UPDATE scans SET final_result = ? WHERE id = ?', ['{broken', 's1']);
  const [plant] = await listPlants(db);
  expect(plant).toMatchObject({ id: 'p1', candidate: null, photoPath: 'photos/s1.jpg' });
});

test('a plant without a scan has no photo or diagnosis', async () => {
  await insertPlant(db, { id: 'p1', name: 'Fern', room: null }, at(0));
  expect((await listPlants(db))[0]).toMatchObject({
    photoPath: null,
    candidate: null,
    diagnoserId: null,
  });
});

test('rooms are the distinct rooms in use, sorted', async () => {
  await insertPlant(db, { id: 'a', name: 'A', room: 'Kitchen' }, at(0));
  await insertPlant(db, { id: 'b', name: 'B', room: 'Balcony' }, at(1));
  await insertPlant(db, { id: 'c', name: 'C', room: 'Kitchen' }, at(2));
  await insertPlant(db, { id: 'd', name: 'D', room: null }, at(3));
  expect(await listRooms(db)).toEqual(['Balcony', 'Kitchen']);
});

test('names are stored exactly as given, injection strings included', async () => {
  const nasty = "Robert'); DROP TABLE plants;--";
  await insertPlant(db, { id: 'p1', name: nasty, room: '🌿 ベランダ' }, at(0));
  expect((await listPlants(db))[0]).toMatchObject({ name: nasty, room: '🌿 ベランダ' });
});

// Scans that aren't a plant yet and haven't finished (plan D4-D6).
test('unfinished scans: pending and ready ones without a plant, newest first', async () => {
  await insertPendingScan(db, { id: 'old', photoPath: 'photos/old.jpg', diagnoserId: 'kindwise-v1' }, at(1));
  await insertPendingScan(db, { id: 'new', photoPath: 'photos/new.jpg', diagnoserId: 'kindwise-v1' }, at(2));
  await markReady(db, 'new', { diagnoserId: 'kindwise-v1', candidates: [{ conditionId: 'sunburn', confidence: 0.7 }] }, at(3));
  await insertPendingScan(db, { id: 'gone', photoPath: 'photos/gone.jpg', diagnoserId: 'kindwise-v1' }, at(4));
  await discardScan(db, 'gone', at(5));
  await persistScan(db, scanFor('p1', 'saved'), at(6));

  expect(await listUnfinishedScans(db)).toEqual([
    { id: 'new', photoPath: 'photos/new.jpg', status: 'ready', createdAt: at(2), ownerId: null },
    { id: 'old', photoPath: 'photos/old.jpg', status: 'pending', createdAt: at(1), ownerId: null },
  ]);
});

describe('getPlantPlan', () => {
  const kindwise = (extra: Partial<ScanInput> = {}): Partial<ScanInput> => ({
    diagnoserId: 'kindwise-v1',
    treatment: { d1: { biological: ['Repot.'], prevention: [], chemical: [] } },
    ...extra,
  });

  beforeEach(async () => {
    await insertPlant(db, { id: 'p1', name: 'Fern', room: null }, at(0));
  });

  test('reads the plant with its latest scan', async () => {
    await persistScan(db, scanFor('p1', 's1'), at(1));
    await persistScan(
      db,
      scanFor('p1', 's2', kindwise({ finalResult: [{ conditionId: 'sunburn', confidence: 0.7 }] })),
      at(2),
    );
    expect(await getPlantPlan(db, 'p1')).toEqual({
      scanId: 's2',
      recovery: null,
      name: 'Fern',
      photoPath: 'photos/s2.jpg',
      scannedAt: at(2),
      diagnoserId: 'kindwise-v1',
      candidate: { conditionId: 'sunburn', confidence: 0.7 },
      treatment: { d1: { biological: ['Repot.'], prevention: [], chemical: [] } },
      unsure: false,
      rejected: false,
    });
  });

  test('is rejected only while the live feedback says no', async () => {
    await persistScan(db, scanFor('p1', 's1'), at(1));
    const answer = (id: string, verdict: 'no' | 'yes' | 'not_sure') =>
      replaceFeedback(db, { id, scanId: 's1', verdict, userGuess: null }, at(2));
    await answer('f1', 'no');
    expect((await getPlantPlan(db, 'p1'))?.rejected).toBe(true);
    await answer('f2', 'yes');
    expect((await getPlantPlan(db, 'p1'))?.rejected).toBe(false);
    await answer('f3', 'not_sure');
    expect((await getPlantPlan(db, 'p1'))?.rejected).toBe(false);
  });

  test('property: after any run of answers, only the last one counts', async () => {
    await persistScan(db, scanFor('p1', 's1'), at(1));
    let n = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('yes' as const, 'no' as const, 'not_sure' as const), {
          minLength: 1,
          maxLength: 8,
        }),
        async (verdicts) => {
          for (const verdict of verdicts) {
            n += 1;
            await replaceFeedback(
              db,
              { id: `f${n}`, scanId: 's1', verdict, userGuess: null },
              at(2),
            );
          }
          expect((await getPlantPlan(db, 'p1'))?.rejected).toBe(verdicts.at(-1) === 'no');
        },
      ),
      { numRuns: 300 },
    );
  });

  test('keeps a scan unsure when the model was, whatever the answers did', async () => {
    await persistScan(
      db,
      scanFor('p1', 's1', { modelResult: [{ conditionId: 'overwatering', confidence: 0.3 }] }),
      at(1),
    );
    expect((await getPlantPlan(db, 'p1'))?.unsure).toBe(true);
  });

  test('skips a deleted scan', async () => {
    await persistScan(db, scanFor('p1', 's1'), at(1));
    await persistScan(db, scanFor('p1', 's2'), at(2));
    await db.runAsync('UPDATE scans SET deleted_at = ? WHERE id = ?', [at(3), 's2']);
    expect((await getPlantPlan(db, 'p1'))?.photoPath).toBe('photos/s1.jpg');
  });

  test('is null for an unknown plant, a deleted plant, or a plant with no scan', async () => {
    expect(await getPlantPlan(db, 'nope')).toBeNull();
    expect(await getPlantPlan(db, 'p1')).toBeNull();
    await persistScan(db, scanFor('p1', 's1'), at(1));
    await db.runAsync('UPDATE plants SET deleted_at = ? WHERE id = ?', [at(2), 'p1']);
    expect(await getPlantPlan(db, 'p1')).toBeNull();
  });

  test('is null when the stored result cannot be read', async () => {
    await persistScan(db, scanFor('p1', 's1'), at(1));
    await db.runAsync("UPDATE scans SET final_result = 'broken' WHERE id = 's1'", []);
    expect(await getPlantPlan(db, 'p1')).toBeNull();
  });

  // treatment-protocols-v1: the plan of a saved plant fits where it grows too.
  test('reads the location answer of the latest scan', async () => {
    await persistScan(
      db,
      scanFor('p1', 's1', { answers: { location: 'location_indoor_pot' } }),
      at(1),
    );
    await persistScan(
      db,
      scanFor('p1', 's2', { answers: { light: 'light_low', location: 'location_ground' } }),
      at(2),
    );
    expect((await getPlantPlan(db, 'p1'))?.location).toBe('location_ground');
  });

  test('"Not sure" is read back as given', async () => {
    await persistScan(db, scanFor('p1', 's1', { answers: { location: 'not_sure' } }), at(1));
    expect((await getPlantPlan(db, 'p1'))?.location).toBe('not_sure');
  });

  test.each([
    ['a scan saved before the question', '{"watering":"water_weekly"}'],
    ['an unknown value', '{"location":"location_moon"}'],
    ['a non-string value', '{"location":{"x":1}}'],
    ['broken JSON', 'not json'],
    ['JSON that is not an object', '["location_ground"]'],
    ['an empty column', ''],
  ])('%s: no location, and the plan still loads', async (_case, raw) => {
    await persistScan(db, scanFor('p1', 's1'), at(1));
    await db.runAsync("UPDATE scans SET answers = ? WHERE id = 's1'", [raw]);
    const plan = await getPlantPlan(db, 'p1');
    expect(plan).not.toBeNull();
    expect(plan?.location).toBeUndefined();
  });

  test.each(['broken', '[]', 'null', '"text"', '{"d1":7}'])(
    'unreadable notes (%s) give no notes, not a failure',
    async (raw) => {
      await persistScan(db, scanFor('p1', 's1', kindwise()), at(1));
      await db.runAsync("UPDATE scans SET treatment = ? WHERE id = 's1'", [raw]);
      const plan = await getPlantPlan(db, 'p1');
      expect(Object.values(plan!.treatment).flatMap((t) => Object.values(t).flat())).toEqual([]);
    },
  );
});
