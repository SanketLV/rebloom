import * as fc from 'fast-check';

import { treatmentFrom } from '@/diagnosis/kindwiseMap';
import type { Candidate, Treatment } from '@/diagnosis/types';
import { parseCandidates, parseJson } from '@/storage/scansRepo';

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
  const value = fc.anything({ maxDepth: 2 });
  const near = (record: fc.Arbitrary<unknown>) =>
    fc.oneof(fc.string(), fc.json(), record.map((v) => JSON.stringify(v) ?? ''));
  const storedResult = near(
    fc.array(
      fc.record(
        {
          condition_id: fc.constantFrom('overwatering', 'healthy', null, 'nonsense'),
          confidence: fc.oneof(fc.double(), value),
          disease: fc.oneof(
            fc.record({ id, name: fc.string(), description: fc.oneof(fc.string(), value) }),
            value,
          ),
        },
        { requiredKeys: ['condition_id', 'confidence'] },
      ),
      { maxLength: 3 },
    ),
  );
  const list = fc.oneof(fc.array(fc.oneof(fc.string(), value), { maxLength: 3 }), value);
  const storedNotes = near(
    fc.dictionary(
      id,
      fc.oneof(fc.record({ biological: list, prevention: list, chemical: list }), value),
    ),
  );

  fc.assert(
    fc.property(storedResult, storedNotes, fc.boolean(), (result, raw, unsure) => {
      const [top] = parseCandidates(result);
      if (!top) return;
      const map = treatmentFrom(parseJson(raw));
      const view = treatmentView(top, map, unsure);
      const key = top.disease?.id;
      const own =
        top.conditionId !== 'healthy' &&
        key !== undefined &&
        Object.prototype.hasOwnProperty.call(map, key)
          ? map[key]
          : notes();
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
});
