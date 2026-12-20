# Spec: Treatment plan fit and sourced steps (v1)

**Created**: 2026-12-19
**Status**: draft
**Author**: Sanket
**Epic**: none (follows `treatment-plan`; the smaller first cut of the "hybrid treatment plan" put on hold 2026-12-19)
**Risk**: high (sourced care steps are new advice in the app; a wrong one can harm a plant. The fit part alone would be medium.)

**Sources**: `.planning/specs/treatment-plan.md` · device screenshots 2026-12-19 (Luffa acutangula, "Nutrient deficiency") · `review.md`

**Decision (2026-12-19)**: no horticulturist is available. Rebloom writes no care advice of its own. Kindwise's notes are filtered and arranged (part A). A few steps are taken from trusted sources and checked for faithfulness to the source, not for correctness (part B).

---

## Problem

The treatment plan shows Kindwise's stock text for the problem, the same for every plant and every place. On 2026-12-19 a ridge gourd growing outdoors got "Replant the plant into fresh soil" and "repot regularly", which is houseplant advice. The notes don't say which nutrient is missing or when to look again.

## Goal

The plan fits where the plant grows, and for nutrient deficiency it helps tell which nutrient is likely missing. Every line is either Kindwise's or a linked trusted source's.

## User Stories

- As a gardener with a sick plant in the ground, I want steps that fit a garden bed, so I'm not told to repot it.
- As an owner of a yellowing plant, I want to tell which nutrient is likely missing, so I buy the right feed.
- As an owner treating a plant, I want to know when to check again, so I know whether the treatment works.

## Requirements

### Part A: fit Kindwise's notes (no new advice)

1. **"Where is it growing?"** is asked with the existing questions, once per scan. Options: "Indoors in a pot", "Outdoors in a pot", "In the ground". Stored in the scan's `answers` JSON as a new `QuestionId` `location`, so no migration. The answer does not re-rank diagnoses.
2. **Pot-only notes hidden for "In the ground".** A note is pot-only when it matches a keyword list (repot, replant, pot, potting, container, drainage hole). Not answered, or answered with a pot: every note shows. The list is tested against real Kindwise notes stored in fixtures.
3. **Check line**: every plan for a problem ends its steps with "Check again in 7 days. If new leaves still look wrong, scan again." Not shown for a healthy result.
4. **Unchanged**: chemical group and its safety line, "About this problem", unsure and rejected handling, demo scans, the "no care steps" message.

### Part B: sourced steps (nutrient deficiency only in v1)

5. **"Which nutrient?"** group above the Kindwise notes when the top problem is Kindwise's nutrient deficiency. Each line describes a leaf pattern and the nutrient it likely points to, worded as "likely", never sure.
6. **Every sourced step comes from one trusted page**: a university extension service or the RHS. No retailer, forum or blog pages. Each step is a close paraphrase with no added claims, and links its source by name ("Source: <name>").
7. **Faithfulness check**: Sanket compares each step with its source and records the checker's name and date in the table. A test fails if any sourced step lacks a source URL, source name, checker or date, or contains a chemical product, dose or brand.
8. A second problem gets sourced steps only by a later change to this spec. v1 stops at one.

### Out of scope (later)

- Rebloom-written protocols for other problems (needs an expert reviewer).
- Gemini or any generated wording.
- Day-7 reminder notification and check-in screen.
- Paywall split. Per-species advice.

## Data Model

No migration. `answers.location` joins the existing answers JSON on `scans`. The sourced steps ship in the bundle (`app/src/plants/sourcedSteps.ts`), keyed by normalized Kindwise disease name.

## API Changes

None.

## UI Changes

- Questions flow: one new question card, same pattern as watering and light.
- Treatment plan: "Which nutrient?" group (part B) with its source link; check line at the end of the steps.
- Screen spec from the product designer before build (`.planning/design/screens/`).

## Edge Cases

1. Scans saved before this ships have no `location`: all notes show.
2. The user edits answers after reading the plan: the plan follows the new location.
3. Every Kindwise note for a problem is pot-only and the plant is in the ground: the "no care steps" message, never an empty group.
4. A keyword hides a note that isn't about pots (e.g. "pot" inside another word): match whole words only; fixtures cover it.
5. Top problem rejected: sourced steps hidden, like chemical notes today.
6. Kindwise renames nutrient deficiency: no sourced steps, Kindwise notes as today. Matched by normalized name like `kindwiseMap.ts` (Kindwise's id for it is unknown); a test pins the name.
7. Unsure result: "We're not sure yet" stays on top; sourced steps still say "likely".
8. Long text at 200 % font: wraps, no clipping. Offline: all local; the source link fails with the browser's own message.

## Testing Criteria

- Unit: pot-only filter (whole words, fixtures of real Kindwise notes); sourced-steps table guard (requirement 7); check line shown and hidden.
- Integration: scan → "In the ground" → no repot notes; old scan without location shows all; nutrient deficiency shows "Which nutrient?" with a source link; other problems don't; unsure keeps its line on top; rejected hides sourced steps.
- Property (fast-check): for any notes and location, the filter only removes notes, never changes one; the plan is never less unsure than the result.
- Accessibility: new question and group have roles and labels; the source is a named link.
- Device: one outdoor plant and one houseplant scanned for real.

## Open questions

1. ~~Which page?~~ RHS "Nutrient deficiencies" (plan, 2026-12-19). Sanket checks the wording against it.
