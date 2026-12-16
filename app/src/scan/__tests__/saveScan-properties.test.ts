import * as fc from 'fast-check';

import { isRejected, markVerdict } from '@/diagnosis/rejection';
import { applyAnswers } from '@/diagnosis/rerank';
import type { Answers, Diagnosis } from '@/diagnosis/types';
import { migrate } from '@/storage/migrations';
import { getPlantPlan, listPlants } from '@/storage/plantsRepo';
import { getScan } from '@/storage/scansRepo';
import { CACHE, fakeFs } from '@/testing/fileSystemFake';
import { createTestDb } from '@/testing/sqljs';

import { saveAsPlant, saveFeedback, storeAnswers } from '../saveScan';
import type { ScanState } from '../session';

jest.mock('@/backend/diagnose', () => ({ confirmDiagnose: jest.fn(async () => {}) }));

const uri = `${CACHE}/scans/scan-1.jpg`;
const diagnosis: Diagnosis = {
  diagnoserId: 'fake-v1',
  candidates: [
    { conditionId: 'underwatering', confidence: 0.45 },
    { conditionId: 'overwatering', confidence: 0.35 },
    { conditionId: 'low_light', confidence: 0.1 },
  ],
};

const step = fc.oneof(
  fc.record({
    t: fc.constant('edit' as const),
    watering: fc.constantFrom('water_2_3_days' as const, 'water_2_weeks' as const, 'not_sure' as const),
  }),
  fc.record({ t: fc.constant('verdict' as const), no: fc.boolean() }),
  fc.record({ t: fc.constant('plant' as const), name: fc.constantFrom('Fern', 'Monty') }),
);

// The worst case: every tap comes before any save has finished, so no tap sees an earlier result.
test('whatever is tapped while saves are running, the last answers and every verdict are stored', async () => {
  let rejectedThenMoved = 0;
  let savedTwice = 0;
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 8 }), fc.boolean(), async (taps, plantLast) => {
      const db = await createTestDb();
      await migrate(db);
      fakeFs.put(uri, { size: 90_000, width: 800, height: 600 });
      let ids = 0;
      const options = { newId: () => `id-${++ids}` };

      let answers: Answers = {};
      const shown = (): ScanState => ({
        scanId: 'scan-1',
        sourceUri: null,
        photo: { uri, width: 800, height: 600, sizeBytes: 90_000 },
        diagnosis,
        answers,
        result: applyAnswers(diagnosis, answers),
        persisted: false,
        photoStored: false,
        stage: 'none',
      });
      let expected = diagnosis;
      let lastNo = false;
      // What the row holds: null until a verdict or a plant makes it. Once the scan is a plant, an
      // edit alone isn't stored; the next save takes it along.
      let stored = null as { answers: Answers; result: Diagnosis } | null;
      const plants: { name: string; saved: ReturnType<typeof saveAsPlant> }[] = [];

      const saves: Promise<unknown>[] = [];
      const steps = plantLast ? [...taps, { t: 'plant' as const, name: 'Basil' }] : taps;
      for (const s of steps) {
        if (s.t === 'edit') {
          answers = { watering: s.watering };
          saves.push(storeAnswers(db, 'scan-1', answers, null));
          if (stored && plants.length === 0) stored = { ...stored, answers };
        } else if (s.t === 'plant') {
          const saved = saveAsPlant(db, shown(), { name: s.name, room: null }, options);
          plants.push({ name: s.name, saved });
          saves.push(saved);
          stored = { answers, result: applyAnswers(expected, answers) };
        } else {
          saves.push(
            saveFeedback(db, shown(), { verdict: s.no ? 'no' : 'yes', userGuess: s.no ? 'something_else' : null }, options),
          );
          expected = markVerdict(expected, shown().result!, s.no);
          lastNo = s.no;
          stored = { answers, result: applyAnswers(expected, answers) };
        }
      }
      await Promise.all(saves);

      const scan = await getScan(db, 'scan-1');
      const listed = await listPlants(db);
      if (!stored) {
        expect(scan).toBeNull(); // answers alone never make a row
        expect(listed).toEqual([]);
        return;
      }
      expect(scan?.answers).toEqual(stored.answers);
      expect(scan?.diagnosis?.candidates).toEqual(expected.candidates);

      // However often it was saved, one scan is one plant: the last name, and its own diagnosis.
      const last = plants.at(-1);
      expect(listed.map((p) => p.name)).toEqual(last ? [last.name] : []);
      if (!last) return;
      if (plants.length > 1) savedTwice += 1;
      for (const { saved } of plants) expect((await saved).plantId).toBe(listed[0].id);
      const top = stored.result.candidates;
      expect(await getPlantPlan(db, listed[0].id)).toMatchObject({
        candidate: { conditionId: top[0].conditionId },
        rejected: isRejected(top, lastNo),
      });
      if (lastNo && !top[0].rejected) rejectedThenMoved += 1;
    }),
    { numRuns: 1000 },
  );
  // The races this is about were reached.
  expect(rejectedThenMoved).toBeGreaterThan(0);
  expect(savedTwice).toBeGreaterThan(0);
}, 120_000);
