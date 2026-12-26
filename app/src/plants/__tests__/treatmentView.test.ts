import * as fc from 'fast-check';

import { treatmentFrom } from '@/diagnosis/kindwiseMap';
import type { Candidate, Treatment } from '@/diagnosis/types';
import { parseCandidates, parseJson } from '@/storage/scansRepo';
import { KINDWISE_NOTES } from '@/testing/kindwiseNotes';

import { isPotOnly } from '../potOnly';
import { SOURCED_STEPS } from '../sourcedSteps';

import { treatmentView } from '../treatmentView';

const disease = (id: string, description: string | null = 'Too much water.') => ({
  id,
  name: 'water excess or uneven watering',
  commonNames: [],
  description,
});

const sick: Candidate = { conditionId: 'overwatering', confidence: 0.8, disease: disease('d1') };

const notes = (part: Partial<Treatment> = {}): Treatment => ({
  biological: [],
  prevention: [],
  chemical: [],
  ...part,
});

test('shows the notes stored under the top disease, and nothing from another', () => {
  const view = treatmentView(
    sick,
    {
      d1: notes({ biological: ['Repot.'], prevention: ['Let it dry.'], chemical: ['Fungicide.'] }),
      d2: notes({ biological: ['Wrong plant advice.'] }),
    },
    false,
  );
  expect(view).toEqual({
    title: 'Overwatering',
    healthy: false,
    unsure: false,
    natural: ['Repot.'],
    prevention: ['Let it dry.'],
    chemical: ['Fungicide.'],
    about: 'Too much water.',
    sourced: null,
  });
});

test.each([
  ['no notes map', sick, undefined],
  ['no notes for this disease', sick, { d2: notes({ biological: ['Other.'] }) }],
  ['a demo result with no disease', { conditionId: 'sunburn', confidence: 0.7 } as Candidate, {}],
])('%s gives empty lists', (_case, top, treatment) => {
  const view = treatmentView(top, treatment, false);
  expect([view.natural, view.prevention, view.chemical]).toEqual([[], [], []]);
});

test.each(['constructor', '__proto__', 'toString'])(
  'a disease id of "%s" never reaches the object prototype',
  (id) => {
    const view = treatmentView({ ...sick, disease: disease(id) }, {}, false);
    expect([view.natural, view.prevention, view.chemical]).toEqual([[], [], []]);
  },
);

test('a healthy result has no care notes and no description, even if some were stored', () => {
  const view = treatmentView(
    { conditionId: 'healthy', confidence: 0.9, disease: disease('d1') },
    { d1: notes({ chemical: ['Spray.'] }) },
    true,
  );
  expect(view).toMatchObject({ title: 'Looks healthy', healthy: true, unsure: true, about: null });
  expect(view.chemical).toEqual([]);
});

test('a blank description is no description', () => {
  expect(treatmentView({ ...sick, disease: disease('d1', '  ') }, {}, false).about).toBeNull();
});

test('property: never throws, never borrows another disease, never drops the unsure flag', () => {
  const key = fc.oneof(fc.string(), fc.constantFrom('d1', '__proto__', 'constructor', 'toString'));
  const lines = fc.array(fc.string(), { maxLength: 3 });
  const treatment = fc.dictionary(
    key,
    fc.record({ biological: lines, prevention: lines, chemical: lines }),
  );
  fc.assert(
    fc.property(key, treatment, fc.boolean(), (id, map, unsure) => {
      const view = treatmentView({ ...sick, disease: disease(id) }, map, unsure);
      const own = Object.prototype.hasOwnProperty.call(map, id) ? map[id] : notes();
      expect(view.natural).toEqual(own.biological);
      expect(view.prevention).toEqual(own.prevention);
      expect(view.chemical).toEqual(own.chemical);
      expect(view.unsure).toBe(unsure);
    }),
    { numRuns: 500 },
  );
});

test('property: any stored JSON gives a safe view or none', () => {
  const id = fc.constantFrom('d1', 'd2', '__proto__', 'constructor');
  const junk = fc.anything({ maxDepth: 2 });
  // Mostly well formed, so runs get past the parsers; junk stays the minority.
  const mostly = (good: fc.Arbitrary<unknown>) =>
    fc.oneof({ weight: 9, arbitrary: good }, { weight: 1, arbitrary: junk });
  const stored = (record: fc.Arbitrary<unknown>) =>
    fc.oneof(
      { weight: 1, arbitrary: fc.string() },
      { weight: 1, arbitrary: fc.json() },
      { weight: 8, arbitrary: record.map((v) => JSON.stringify(v) ?? '') },
    );
  const storedResult = stored(
    fc.array(
      fc.record({
        condition_id: fc.constantFrom('overwatering', 'healthy', null, 'nonsense'),
        confidence: mostly(fc.double({ min: 0, max: 1, noNaN: true })),
        disease: mostly(fc.record({ id, name: fc.string(), description: fc.string() })),
      }),
      { minLength: 1, maxLength: 1 },
    ),
  );
  const list = mostly(fc.array(fc.string({ minLength: 1 }), { maxLength: 3 }));
  const storedNotes = stored(
    fc.dictionary(id, mostly(fc.record({ biological: list, prevention: list, chemical: list })), {
      minKeys: 2,
    }),
  );

  // A property whose runs are all filtered out proves nothing, so count the ones that matter.
  let sickWithNotes = 0;
  let healthyWithNotes = 0;
  fc.assert(
    fc.property(storedResult, storedNotes, fc.boolean(), (result, raw, unsure) => {
      const [top] = parseCandidates(result);
      if (!top) return;
      const map = treatmentFrom(parseJson(raw));
      const view = treatmentView(top, map, unsure);
      const key = top.disease?.id;
      const found =
        key !== undefined && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : notes();
      const healthy = top.conditionId === 'healthy';
      const own = healthy ? notes() : found;
      if (Object.values(found).flat().length > 0) {
        if (healthy) healthyWithNotes += 1;
        else sickWithNotes += 1;
      }
      expect([view.natural, view.prevention, view.chemical]).toEqual([
        own.biological,
        own.prevention,
        own.chemical,
      ]);
      expect(view.unsure).toBe(unsure);
      expect(typeof view.title).toBe('string');
      for (const line of [...view.natural, ...view.prevention, ...view.chemical])
        expect(typeof line).toBe('string');
    }),
    { numRuns: 1000 },
  );
  expect(sickWithNotes).toBeGreaterThan(100);
  expect(healthyWithNotes).toBeGreaterThan(30);
});

// treatment-protocols-v1, part A: notes fit where the plant grows.
describe('where the plant grows', () => {
  const nutrient: Candidate = {
    conditionId: null,
    confidence: 0.46,
    disease: { id: 'nd', name: 'nutrient deficiency', commonNames: [], description: null },
  };
  const real = { nd: KINDWISE_NOTES['nutrient deficiency'] };

  test('in the ground: pot-only notes are gone, the rest keep their order', () => {
    const view = treatmentView(nutrient, real, false, 'location_ground');
    expect(view.natural).toEqual(['Add manure or compost to the soil.']);
    expect(view.prevention).toEqual([
      'Apply fertilizer regularly. Fertilizing is especially important during spring and summer.',
      'Choose suitable neighboring plants. Plants with similar nutrient requirements should not be planted close to each other.',
    ]);
  });

  test('the chemical group is never filtered', () => {
    const map = { nd: notes({ chemical: ['Repot, then apply a pot drench.'] }) };
    expect(treatmentView(nutrient, map, false, 'location_ground').chemical).toEqual([
      'Repot, then apply a pot drench.',
    ]);
  });

  test.each([undefined, 'not_sure', 'location_indoor_pot', 'location_outdoor_pot'] as const)(
    '%s: every note shows',
    (location) => {
      const view = treatmentView(nutrient, real, false, location);
      expect(view.natural).toEqual(real.nd.biological);
      expect(view.prevention).toEqual(real.nd.prevention);
      expect(view.chemical).toEqual(real.nd.chemical);
    },
  );

  test('in the ground, every note pot-only: the gentle lists are empty, not missing', () => {
    const map = { nd: notes({ biological: ['Repot it.'], prevention: ['Use a bigger pot.'] }) };
    const view = treatmentView(nutrient, map, false, 'location_ground');
    expect([view.natural, view.prevention]).toEqual([[], []]);
  });
});

// treatment-protocols-v1, part B.
describe('sourced steps', () => {
  const named = (name: string): Candidate => ({
    conditionId: null,
    confidence: 0.5,
    disease: { id: 'x', name, commonNames: [], description: null },
  });

  test('nutrient deficiency, in any case, gets the RHS steps', () => {
    expect(treatmentView(named('Nutrient Deficiency'), {}, true).sourced).toBe(
      SOURCED_STEPS['nutrient deficiency'],
    );
  });

  test.each([
    ['another problem', named('water deficiency')],
    ['a demo result', { conditionId: 'sunburn', confidence: 0.7 } as Candidate],
    [
      'a healthy result that still names the disease',
      { ...named('nutrient deficiency'), conditionId: 'healthy' } as Candidate,
    ],
  ])('%s gets none', (_case, top) => {
    expect(treatmentView(top, {}, false).sourced).toBeNull();
  });
});

test('property: the filter only removes notes, never edits one, and keeps the unsure flag', () => {
  const line = fc.oneof(
    fc.string(),
    fc.constantFrom('Repot it.', 'Use a pot.', 'Remove spotted leaves.', 'Add potassium.'),
  );
  const lines = fc.array(line, { maxLength: 4 });
  const location = fc.constantFrom(
    undefined,
    'not_sure',
    'location_indoor_pot',
    'location_outdoor_pot',
    'location_ground',
  ) as fc.Arbitrary<Parameters<typeof treatmentView>[3]>;
  fc.assert(
    fc.property(lines, lines, lines, fc.boolean(), location, (bio, prev, chem, unsure, where) => {
      const view = treatmentView(
        sick,
        { d1: notes({ biological: bio, prevention: prev, chemical: chem }) },
        unsure,
        where,
      );
      const kept = (input: string[]) =>
        where === 'location_ground' ? input.filter((n) => !isPotOnly(n)) : input;
      expect(view.natural).toEqual(kept(bio));
      expect(view.prevention).toEqual(kept(prev));
      expect(view.chemical).toEqual(chem);
      expect(view.unsure).toBe(unsure);
    }),
    { numRuns: 500 },
  );
});
