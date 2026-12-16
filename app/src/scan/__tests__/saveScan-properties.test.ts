import * as fc from 'fast-check';

import { isRejected, markVerdict } from '@/diagnosis/rejection';
import { applyAnswers } from '@/diagnosis/rerank';
import type { Answers, Diagnosis } from '@/diagnosis/types';
import { migrate } from '@/storage/migrations';
import { getPlantPlan } from '@/storage/plantsRepo';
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
);

// The worst case: every tap comes before any save has finished, so no tap sees an earlier result.
test('whatever is tapped while saves are running, the last answers and every verdict are stored', async () => {
  let rejectedThenMoved = 0;
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 8 }), fc.boolean(), async (steps, plant) => {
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
      let anyVerdict = false;
      let lastNo = false;

      const saves: Promise<unknown>[] = [];
      for (const s of steps) {
        if (s.t === 'edit') {
          answers = { watering: s.watering };
          saves.push(storeAnswers(db, 'scan-1', answers, null));
        } else {
          saves.push(
            saveFeedback(db, shown(), { verdict: s.no ? 'no' : 'yes', userGuess: s.no ? 'something_else' : null }, options),
          );
          expected = markVerdict(expected, shown().result!, s.no);
          anyVerdict = true;
          lastNo = s.no;
        }
      }
      const saved = plant ? saveAsPlant(db, shown(), { name: 'Fern', room: null }, options) : null;
      await Promise.all([...saves, saved]);

      const scan = await getScan(db, 'scan-1');
      if (!anyVerdict && !plant) {
        expect(scan).toBeNull(); // answers alone never make a row
        return;
      }
      expect(scan?.answers).toEqual(answers);
      expect(scan?.diagnosis?.candidates).toEqual(expected.candidates);
      if (saved) {
        const top = applyAnswers(expected, answers).candidates;
        const { plantId } = await saved;
        expect(await getPlantPlan(db, plantId)).toMatchObject({
          candidate: { conditionId: top[0].conditionId },
          rejected: isRejected(top, lastNo),
        });
        if (lastNo && !top[0].rejected) rejectedThenMoved += 1;
      }
    }),
    { numRuns: 1000 },
  );
  expect(rejectedThenMoved).toBeGreaterThan(20); // the race this is about was reached
}, 120_000);
