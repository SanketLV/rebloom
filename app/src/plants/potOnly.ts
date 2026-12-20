// Words that only make sense for a plant in a pot (spec requirement 2). Whole words only, so
// "spotted" or "potassium" never match; a letter, mark or digit on either side breaks the word.
// "move the plant": a plant in the ground can't be moved (Kindwise water-deficiency note).
const POT_ONLY =
  /(?:^|[^\p{L}\p{M}\p{N}])(?:repot|repotted|repotting|replant|replanting|pots?|potted|potting|containers?|drainage holes?|move\s+the\s+plant)(?![\p{L}\p{M}\p{N}])/u;

// review.md: strip invisible characters and compare case-insensitively.
export const isPotOnly = (note: string): boolean =>
  POT_ONLY.test(note.replace(/\p{Cf}/gu, '').toLowerCase());
