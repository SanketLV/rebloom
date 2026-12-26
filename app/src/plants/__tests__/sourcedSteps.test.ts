import { SOURCED_STEPS, sourcedStepsFor } from '../sourcedSteps';

const all = Object.values(SOURCED_STEPS);

// Spec requirement 8: v1 stops at one problem.
test('v1 has sourced steps for nutrient deficiency only', () => {
  expect(Object.keys(SOURCED_STEPS)).toEqual(['nutrient deficiency']);
});

// Spec requirement 7: every step is traceable to its page and was checked by a person.
describe.each(all.map((s) => [s.title, s] as const))('%s', (_title, sourced) => {
  test('names its source, its checker and the day it was checked', () => {
    expect(sourced.source.name.trim()).not.toBe('');
    expect(sourced.source.title.trim()).not.toBe('');
    expect(sourced.checkedBy.trim()).not.toBe('');
    expect(sourced.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(sourced.checkedOn))).toBe(false);
  });

  // Requirement 6: the RHS or a university extension service, never a shop, forum or blog.
  test('links an https RHS or university extension page', () => {
    const url = new URL(sourced.source.url);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toMatch(/(^|\.)rhs\.org\.uk$|\.edu$/);
  });

  // No product, dose or brand: products stay in Kindwise's chemical group, behind its safety line.
  test.each(sourced.steps.map((step) => [step]))('no product, dose or brand: %s', (step) => {
    expect(step).not.toMatch(/\d/);
    expect(step).not.toMatch(/[®™©]/);
    expect(step).not.toMatch(
      /\b(epsom|chelated?|sulphate|sulfate|dolomite|lime|liming|fungicide|pesticide|spray|hydrogel|miracle-?gro|baby bio|phostrogen|tomorite)\b/i,
    );
  });

  // Requirement 5: a leaf pattern points at a nutrient as "likely", never sure.
  test('every line that names a nutrient says "likely"', () => {
    const nutrient = /\b(nitrogen|phosphorus|potassium|magnesium|iron|manganese)\b/i;
    for (const step of sourced.steps.filter((s) => nutrient.test(s))) {
      expect(step).toMatch(/\blikely\b/);
    }
    expect(sourced.steps.some((s) => nutrient.test(s))).toBe(true);
  });
});

// Spec edge 6: matched by Kindwise's name, normalized like kindwiseMap.ts.
test.each([
  'Nutrient deficiency',
  'nutrient deficiency',
  '  NUTRIENT   DEFICIENCY ',
  'Nutrient\u200B deficiency',
])('finds the steps for %j', (name) => {
  expect(sourcedStepsFor(name)).toBe(SOURCED_STEPS['nutrient deficiency']);
});

test.each([
  'water deficiency',
  'nutrient',
  'constructor',
  '__proto__',
  'toString',
  '',
  'hasOwnProperty',
])('no steps for %j', (name) => {
  expect(sourcedStepsFor(name)).toBeNull();
});
