import { normalize } from '@/diagnosis/kindwiseMap';

// Steps paraphrased from one trusted page, with source-check provenance below (spec part B). Not
// Rebloom's own advice: no step adds a claim the page doesn't make, and none names a product,
// dose or brand (sourcedSteps.test.ts enforces both the fields and the words).
export type SourcedSteps = {
  title: string;
  steps: string[];
  source: { name: string; title: string; url: string };
  checkedBy: string;
  // YYYY-MM-DD.
  checkedOn: string;
};

// Keyed by Kindwise's disease name, normalized (plan D2: its id for it is unknown).
export const SOURCED_STEPS: Record<string, SourcedSteps> = {
  'nutrient deficiency': {
    title: 'Which nutrient?',
    steps: [
      "First rule out dry or waterlogged soil, too little light, or a plant that hasn't rooted in well: they can look like a missing nutrient.",
      'Older leaves turn pale yellow first, spreading to younger ones, and the plant is spindly and stunted: likely nitrogen.',
      'Older leaves turn purple, then dull yellow, and growth is stunted: likely phosphorus. This is uncommon in garden soil.',
      'Yellow or purple-red tints, with brown starting at the edges of mature leaves: likely potassium.',
      'Yellow between the veins, sometimes with reddish-brown tints, and older leaves turning brown with dead patches before dropping early: likely magnesium.',
      'Yellow between the veins of the youngest leaves: likely iron. Mostly on mature leaves: likely manganese. Both are harder for roots to take up in alkaline soil, such as chalk.',
      'Some of these signs look alike, so treat them as hints, not a sure answer.',
      'Very acid or alkaline soil locks up some nutrients: a soil pH test shows which you have. Too much fertiliser harms plants too.',
    ],
    source: {
      name: 'RHS',
      title: 'Nutrient deficiencies',
      url: 'https://www.rhs.org.uk/prevention-protection/nutrient-deficiencies',
    },
    // Compared line by line with the page text on this day (spec requirement 7). Sanket asked
    // Claude to do the check (2026-12-20); a person still reads the diff (high risk).
    checkedBy: "Claude, at Sanket's request",
    checkedOn: '2026-12-20',
  },
};

export function sourcedStepsFor(diseaseName: string): SourcedSteps | null {
  const key = normalize(diseaseName);
  // Own keys only: a name such as "constructor" must not reach the object prototype.
  return Object.prototype.hasOwnProperty.call(SOURCED_STEPS, key) ? SOURCED_STEPS[key] : null;
}
