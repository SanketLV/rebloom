// Words that only make sense for a plant in a pot (spec requirement 2). Whole words only, so
// "spotted" or "potassium" never match; a letter, mark or digit on either side breaks the word.
// "move the plant(s)" / "move plants" / "relocate the plant": a plant in the ground can't be moved
// (Kindwise water-deficiency note).
// Left out on purpose (break-test #1): "pots" and "container(s)" also appear in advice for every
// plant ("clean tools and pots", "collect leaves in a container"), and "pot marigold" is a plant.
// ponytail: a whole note is hidden when one part is pot-only ("Water when dry; for potted plants,
// check the drainage holes"); notes are never edited, so splitting them would need a spec change.
const POT_ONLY =
  /(?:^|[^\p{L}\p{M}\p{N}])(?:repot|repotted|repotting|replant|replanting|pot(?!\s+marigolds?(?![\p{L}\p{M}\p{N}]))|potted|potting|saucers?|planters?|drainage holes?|move\s+(?:the\s+plants?|plants)|relocate\s+the\s+plant)(?![\p{L}\p{M}\p{N}])/u;

// review.md: strip invisible characters and compare case-insensitively.
export const isPotOnly = (note: string): boolean =>
  POT_ONLY.test(note.replace(/\p{Cf}/gu, '').toLowerCase());
