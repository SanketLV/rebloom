import type { Treatment } from '@/diagnosis/types';

// Kindwise's notes word for word, from one real scan (ridge gourd leaf, 2026-12-19, plan
// "Kindwise probe"). Kindwise sends the same notes for a disease whatever the plant.
export const KINDWISE_NOTES: Record<'nutrient deficiency' | 'water deficiency', Treatment> = {
  'nutrient deficiency': {
    chemical: [
      'Apply missing nutrients to the plant foliage (suitable for quick help). Follow the instructions on the chosen product to prevent excessive fertilizer usage.',
      'Apply missing nutrients to the soil (suitable for long-term help). Follow the instructions on the chosen product to prevent excessive fertilizer usage.',
    ],
    biological: [
      'Replant the plant into fresh soil rich in nutrients.',
      'Add manure or compost to the soil.',
    ],
    prevention: [
      'Apply fertilizer regularly. Fertilizing is especially important during spring and summer.',
      'Change the soil regularly. Plants should be repotted when the soil is compacted, depleted of nutrients, and no longer retains water.',
      'Choose suitable neighboring plants. Plants with similar nutrient requirements should not be planted close to each other.',
    ],
  },
  'water deficiency': {
    chemical: [
      'You may apply hydrogel for plants to the soil to increase water retention capacity.',
    ],
    biological: [
      'For potted plants: if the soil is really dry, you may immerse the whole pot in water and wait until the soil absorbs the water.',
      'Replant the plant into a bigger pot, which has a higher retention capacity.',
      'Temporarily move the plant to a more shady place (roots might be damaged and do not manage to supply the plant with water).',
    ],
    prevention: ['Mulch plants with a layer of organic mulch to reduce soil evaporation.'],
  },
};
