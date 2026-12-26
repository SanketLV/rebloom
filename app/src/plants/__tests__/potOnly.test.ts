import * as fc from 'fast-check';

import { KINDWISE_NOTES } from '@/testing/kindwiseNotes';

import { isPotOnly } from '../potOnly';

const NUTRIENT = KINDWISE_NOTES['nutrient deficiency'];
const WATER = KINDWISE_NOTES['water deficiency'];

// Every real note, sorted by hand: pot-only means it can't be done to a plant in the ground.
test.each([
  [NUTRIENT.biological[0], true], // Replant the plant into fresh soil…
  [NUTRIENT.biological[1], false], // Add manure or compost…
  [NUTRIENT.prevention[0], false], // Apply fertilizer regularly…
  [NUTRIENT.prevention[1], true], // Change the soil… repotted…
  [NUTRIENT.prevention[2], false], // …should not be planted close…
  [NUTRIENT.chemical[0], false],
  [NUTRIENT.chemical[1], false],
  [WATER.biological[0], true], // For potted plants…
  [WATER.biological[1], true], // Replant the plant into a bigger pot…
  [WATER.biological[2], true], // Temporarily move the plant…
  [WATER.prevention[0], false], // Mulch plants…
  [WATER.chemical[0], false],
])('real Kindwise note %#: %s', (note, potOnly) => {
  expect(isPotOnly(note)).toBe(potOnly);
});

test.each([
  'Repot it.',
  'repotting helps',
  'Use a container with drainage holes.',
  'Keep it in a POT.',
  'Choose a pot with a drainage hole',
  'Move the  plant somewhere cooler.',
  // Break-test #2: pot-only advice the first list missed.
  'Empty the saucer after watering.',
  'Use a planter with good drainage.',
  'Move plants to a shadier place.',
  'Move the plants to a shadier place.',
  'Relocate the plant to a sheltered spot.',
])('pot words as whole words: %s', (note) => {
  expect(isPotOnly(note)).toBe(true);
});

// Break-test #1: a pot word alone doesn't make advice pot-only; these help plants in the ground too.
test.each([
  'Collect fallen leaves in a container and destroy them.',
  'Disinfect tools and pots after use.',
  'Plant pot marigold nearby to draw pests away.',
  'Grow pot marigolds as companions.',
  'Transplant the plant to a sunnier spot.',
  'Move the affected leaves away from healthy ones.',
])('not pot-only, though it names a pot: %s', (note) => {
  expect(isPotOnly(note)).toBe(false);
});

// "pot" inside another word is not about pots (spec edge 4).
test.each([
  'Remove spotted leaves.',
  'Add potassium.',
  'Plants planted too close compete.',
  'Hotpot',
  'Bring compost.',
  'Movement of the plant',
  '',
])('not pot-only: %s', (note) => {
  expect(isPotOnly(note)).toBe(false);
});

test('a letter next to the word, accented or not, keeps it from matching', () => {
  expect(isPotOnly('épot')).toBe(false);
  expect(isPotOnly('potś')).toBe(false);
});

test('invisible characters inside a word do not hide it', () => {
  expect(isPotOnly('Re\u200Bpot it.')).toBe(true);
  expect(isPotOnly('\u2066Replant\u2069 the plant')).toBe(true);
});

test('property: never throws, and case or invisible characters never change the answer', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'grapheme' }), fc.integer({ min: 0, max: 50 }), (text, at) => {
      const answer = isPotOnly(text);
      expect(typeof answer).toBe('boolean');
      expect(isPotOnly(text.toUpperCase())).toBe(isPotOnly(text.toLowerCase()));
      const i = Math.min(at, text.length);
      expect(isPotOnly(text.slice(0, i) + '\u200B' + text.slice(i))).toBe(answer);
    }),
  );
});
