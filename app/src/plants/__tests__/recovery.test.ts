import * as fc from 'fast-check';

import { careContext, nextVisit, readJournal, recordVisit, type CareContext } from '../recovery';

const start = '2026-12-25T10:00:00.000Z';
const day2 = '2026-12-27T10:00:00.000Z';
const day7 = '2027-01-01T10:00:00.000Z';
const ground: CareContext = { topic: 'nutrient', setting: 'ground', unsure: true };
const mites: CareContext = { topic: 'spider_mites', setting: 'indoor', unsure: false };
const actions = (ctx: CareContext, raw: string | null, at: string) =>
  nextVisit(ctx, raw, at)?.choices ?? [];

test('only an eligible scan starts care, and a weak result stays weak', () => {
  const top = {
    conditionId: null,
    confidence: 0.46,
    disease: {
      id: 'nd',
      name: '  NÚTRIENT  deficiency ',
      commonNames: [],
      description: null,
    },
  };
  expect(careContext(top, 'location_ground', false, false, false)).toEqual(ground);
  expect(careContext(top, undefined, false, true, false)).toBeNull();
  expect(careContext(top, undefined, false, false, true)).toBeNull();
  expect(
    careContext({ ...top, conditionId: 'healthy' }, undefined, false, false, false),
  ).toBeNull();
});

test('the ridge gourd starts at moisture, keeps its date and can deteriorate early', () => {
  const wet = recordVisit(ground, null, 'wet', start);
  expect(nextVisit(ground, wet, start)).toMatchObject({ dueAt: day2 });
  expect(actions(ground, wet, start).map((c) => c.id)).toContain('worse');
  expect(() => recordVisit(ground, wet, 'better', start)).toThrow();
  const stop = recordVisit(ground, wet, 'worse', start);
  expect(nextVisit(ground, stop, start)).toMatchObject({ dueAt: null, choices: [] });
  const improved = recordVisit(ground, wet, 'better', day2);
  expect(nextVisit(ground, improved, day2)?.dueAt).toBe(day7);
  expect(readJournal(ground, improved)).toHaveLength(2);
  expect(actions(ground, improved, day7).map((c) => c.id)).toContain('finish');
  const stillWet = recordVisit(ground, wet, 'same', day2);
  expect(nextVisit(ground, stillWet, day2)?.last?.action).toMatch(/drainage/i);
});

test('a product requires further evidence, a suitable setting and confidence', () => {
  const rinse = recordVisit(mites, null, 'rinse', start);
  expect(actions(mites, rinse, day2).some((c) => c.product)).toBe(false);
  expect(actions(mites, rinse, day7).find((c) => c.product)?.action).toMatch(/insecticidal soap/i);
  for (const ctx of [{ ...mites, unsure: true }, { ...mites, setting: 'unknown' } as const]) {
    expect(actions(ctx, recordVisit(ctx, null, 'rinse', start), day7).some((c) => c.product)).toBe(
      false,
    );
  }
  expect(actions({ ...ground, unsure: false }, null, start).find((c) => c.product)?.label).toMatch(
    /test/i,
  );
});

test('corrupt or impossible histories cannot unlock a treatment', () => {
  for (const raw of ['{}', '[]', 'bad', JSON.stringify([{ at: start, id: 'soap' }])]) {
    expect(nextVisit(mites, raw, day7)).toBeNull();
  }
  fc.assert(
    fc.property(fc.string(), (raw) => {
      expect(() => nextVisit(ground, raw, start)).not.toThrow();
    }),
  );
});

test('new evidence changes the next step, and feeding cannot repeat', () => {
  const ctx = { ...ground, unsure: false };
  const wet = recordVisit(ctx, null, 'wet', start);
  expect(actions(ctx, wet, day2).map((c) => c.id)).not.toContain('feed');
  const older = recordVisit(ctx, wet, 'older', day2);
  const later = '2027-01-03T10:00:00.000Z';
  const fed = recordVisit(ctx, older, 'feed', later);
  expect(actions(ctx, fed, '2027-01-11T10:00:00.000Z').some((c) => c.product)).toBe(false);
  expect(
    actions(ctx, fed, '2027-01-11T10:00:00.000Z').find((c) => c.id === 'better')?.watch,
  ).toMatch(/newest/);
});

test('kitchen compost is a slow garden option only and never stacks with feed', () => {
  const ctx = { ...ground, unsure: false };
  const compost = recordVisit(ctx, null, 'compost', start);
  expect(actions(ctx, compost, day7).some((c) => c.product)).toBe(false);
  expect(actions(ground, null, start).some((c) => c.id === 'compost')).toBe(false);
  const indoors = actions({ ...ctx, setting: 'indoor' }, null, start);
  expect(indoors.some((c) => c.id === 'compost')).toBe(false);
  expect(indoors.find((c) => c.product)?.action).toMatch(/houseplant/);
});

test('confidence changes preserve the journal without unlocking a product option', () => {
  const raw = recordVisit(ground, null, 'wet', start);
  const stronger = { ...ground, unsure: false };
  expect(nextVisit(stronger, raw, day2)?.last?.id).toBe('wet');
  const older = recordVisit(stronger, raw, 'older', day2);
  expect(actions(stronger, older, '2027-01-03T10:00:00.000Z').some((c) => c.product)).toBe(false);
  const rinse = recordVisit(mites, null, 'rinse', start);
  const weaker = { ...mites, unsure: true };
  expect(nextVisit(weaker, rinse, day7)?.last?.id).toBe('rinse');
  expect(actions(weaker, rinse, day7).some((c) => c.product)).toBe(false);
  expect(nextVisit({ ...ground, topic: 'overwatering' }, raw, day2)).toBeNull();
});

test('the improvement check names the evidence specific to the first action', () => {
  const wet = recordVisit(ground, null, 'wet', start);
  const rinse = recordVisit(mites, null, 'rinse', start);
  expect(actions(ground, wet, day2).find((c) => c.id === 'better')?.label).toMatch(/draining/);
  expect(actions(mites, rinse, day7).find((c) => c.id === 'better')?.label).toMatch(
    /fewer moving specks/,
  );
});

test('only trusted care sources, unique choices and no product for unsure or unknown settings', () => {
  for (const topic of [
    'low_light',
    'sunburn',
    'other',
    'nutrient',
    'root_rot',
    'underwatering',
    'overwatering',
    'spider_mites',
  ] as const) {
    for (const setting of ['ground', 'indoor', 'outdoor', 'unknown'] as const) {
      for (const unsure of [true, false]) {
        const ctx = { topic, setting, unsure };
        const visit = nextVisit(ctx, null, start);
        if (!visit) throw new Error('Expected an initial visit');
        if (topic !== 'other') expect(visit.sources.length).toBeGreaterThan(0);
        for (const [, url] of visit.sources) {
          expect(url).toMatch(/^https:\/\/(www\.rhs\.org\.uk|extension\.(umd|umn)\.edu)\//);
        }
        const ids = visit.choices.map((c) => c.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const c of visit.choices) {
          const raw = recordVisit(ctx, null, c.id, start);
          const later = actions(ctx, raw, day7);
          if (unsure || setting === 'unknown')
            expect([c, ...later].some((option) => option.product)).toBe(false);
        }
      }
    }
  }
});

test('a new mite observation can lead to rinsing before products are considered', () => {
  const unsure = recordVisit(mites, null, 'observe', start);
  const rinsed = recordVisit(mites, unsure, 'rinse', day2);
  expect(actions(mites, rinsed, day2).map((c) => c.id)).toEqual(['worse']);
  expect(actions(mites, rinsed, day7).some((c) => c.product)).toBe(true);
});

test('no uncertain history can suggest a product and ground care never calls for a pot', () => {
  fc.assert(
    fc.property(fc.array(fc.nat(), { maxLength: 12 }), (indices) => {
      let raw: string | null = null;
      for (const [i, n] of indices.entries()) {
        const at = new Date(Date.parse(start) + i * 7 * 86400000).toISOString();
        const choices = actions(ground, raw, at);
        for (const c of choices) {
          expect(c.product).toBeFalsy();
          expect(c.action).not.toMatch(/potting|repot|saucer|\bpot\b/i);
        }
        if (!choices.length) break;
        raw = recordVisit(ground, raw, choices[n % choices.length].id, at);
      }
    }),
  );
});
