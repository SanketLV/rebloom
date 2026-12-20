# Plan: Treatment plan fit and sourced steps (v1)

**Spec**: `.planning/specs/treatment-protocols-v1.md`
**Design**: `.planning/design/screens/treatment-protocols-v1.md` (task 0, not written yet)
**Epic**: none
**Created**: 2026-12-19
**Status**: approved (Sanket, 2026-12-19)
**Stack**: Expo SDK 58 app only. No backend, database migration or new package.
**Risk**: high (sourced care steps). Property tests, an adversarial review offered, and a person reads the diff.

**Before building**: PR #66 (scan date + spec) merged. Branch `feature/treatment-protocols-v1` from `origin/develop`, commit this plan and the design there.

---

## Architecture

```
QUESTIONS (+ location) ──> answers JSON on scans (existing column)
                                 │
scan/treatment.tsx  (session) ───┤
plant/[id].tsx  (getPlantPlan) ──┴─> treatmentView(top, notes, unsure, location)
                                          │  ├─ potOnly filter (natural, prevention)
                                          │  └─ sourcedSteps lookup (by disease name)
                                          └─> <TreatmentPlan> (display only)
```

Same shape as `treatment-plan`: two thin routes, one pure function that decides what to say, one component that shows it. Location travels as an ordinary answer, so storage, resume and editing answers already carry it.

### Decisions

| # | Decision | Why |
|---|---|---|
| D1 | `location` is a 4th entry in `QUESTIONS`, asked last, options `location_indoor_pot`, `location_outdoor_pot`, `location_ground` (+ "Not sure"). | `answersFrom`, the questions screen, resume and Result chips pick it up with no other change. `rerank` ignores unknown options, so it never moves a diagnosis. The designer may move it first (task 0). |
| D2 | Sourced steps match Kindwise's disease by **normalized name** ("nutrient deficiency"), reusing `normalize` from `diagnosis/kindwiseMap.ts`. | Differs from the spec (which said by id): we don't know Kindwise's id for it, and `kindwiseMap` already matches by name. A test pins the name; another name never matches, so the plan falls back to Kindwise's notes. Spec edge 6 updated to match. |
| D3 | The pot-only filter runs on `natural` and `prevention` only. `chemical` is unchanged. | Spec requirement 4. |
| D4 | Sourced steps hold no fix with a product, dose or brand. They help tell the nutrient apart and say what to check first. | Spec requirement 7. The RHS page names products (Epsom salts, chelated iron); those stay out. |
| D5 | The check line is drawn by `TreatmentPlan` whenever the result is not healthy. | It is the same for every problem; no data needed. |

### Kindwise probe (2026-12-19)

One real scan (ridge gourd leaf, 1 credit, identification deleted after): 2 disease suggestions, nutrient deficiency 0.463 and water deficiency 0.129. `classification` was `[]` and `cause` `null` on both; no `redundant` flag; no follow-up question. So Kindwise names no nutrient and no sub-type, which confirms part B. Its treatment text is the same as the device screenshot (generic per disease). `latitude`/`longitude` were `null`: no location sent. Each disease has a `url` (Wikipedia, Missouri Botanical Garden) that we fetch and don't show.

### Source (part B)

RHS, "Nutrient deficiencies", https://www.rhs.org.uk/prevention-protection/nutrient-deficiencies (fetched 2026-12-19).

Draft steps, paraphrased. Sanket checks each one against the page before task 3 is committed:

| # | Step (draft) |
|---|---|
| 1 | First check watering and drainage: too little or too much water can look like a missing nutrient. |
| 2 | Older leaves pale yellow first, spreading to new ones, plant small and thin: likely nitrogen. |
| 3 | Older leaves turn purple, then dull yellow, plant stunted: likely phosphorus. |
| 4 | Edges of mature leaves turn brown, with yellow or purple-red tints: likely potassium. |
| 5 | Yellow between the veins of older leaves, later brown patches: likely magnesium. |
| 6 | Yellow between the veins of the youngest leaves: likely iron. On mature leaves: likely manganese. Common in chalky soil. |
| 7 | A simple soil pH test helps tell these apart. Too much feed causes damage of its own. |

### New files (`app/src/`)

| File | Purpose |
|---|---|
| `plants/potOnly.ts` | `isPotOnly(note)`: whole-word keyword match |
| `plants/sourcedSteps.ts` | Table: disease name → title, steps, source, checker, date |
| `plants/__tests__/potOnly.test.ts` | Keyword cases, real Kindwise notes, property test |
| `plants/__tests__/sourcedSteps.test.ts` | Table guard (requirement 7) and name lookup |
| `plants/__tests__/fixtures/kindwiseNotes.ts` | Real Kindwise notes from the 2026-12-19 probe: nutrient deficiency and water deficiency, all groups |

### Files to change (`app/src/`)

| File | Change | Why |
|---|---|---|
| `diagnosis/types.ts` | `QuestionId` + `'location'`; three `OptionId`s | D1 |
| `diagnosis/questions.ts` | 4th question with chips | Requirement 1 |
| `diagnosis/kindwiseMap.ts` | Export `normalize` | D2 |
| `plants/treatmentView.ts` | `location` param; filter; `sourced` field | Requirements 2, 5 |
| `plants/components/TreatmentPlan.tsx` | "Which nutrient?" card, source link, check line; sourced hidden when rejected | Requirements 3, 5, 6; edge 5 |
| `storage/plantsRepo.ts` | `getPlantPlan` reads `s.answers`, returns `location` | Saved plants filter too |
| `app/scan/treatment.tsx`, `app/plant/[id].tsx` | Pass `location` | |
| `__tests__/scan-flow.test.tsx`, `kindwise-flow.test.tsx`, `treatment-plan.test.tsx` | Question loops go from 3 to 4 steps | D1 |

### Key rules for the code

- Keyword match is whole words, case-insensitive, on text normalized like other user-facing text (strip `\p{Cf}`, trim). Keywords: repot, repotted, repotting, replant, replanting, pot, pots, potted, potting, container, containers, drainage hole(s). Phrase: "move the plant" (a plant in the ground can't be moved; real water-deficiency note, 2026-12-19).
- The filter only removes notes; it never edits one.
- Sourced lookup uses own keys only (same rule as `treatmentView` today).
- The source link uses `Linking.openURL` with the fixed URL from the table, never text from Kindwise. Check the SDK 58 docs before use.
- Colors, spacing and type from `theme/tokens.ts`. New copy is plain text in `<Text>`.

---

## Tasks

Each task is one commit, test first (red, then green).

### Phase 0: design

| # | Task | Owner |
|---|---|---|
| 0 | Screen spec: question card, "Which nutrient?" card with source link, check line, states (no location, all notes hidden, rejected, unsure, 200 % text) | `product-designer` |

### Phase 1: data and rules

| # | Task | Files | Test first |
|---|---|---|---|
| 1 | Location question | `diagnosis/types.ts`, `diagnosis/questions.ts`, flow tests | 4 questions; answer stored and read back; unknown stored value dropped; `rerank` unchanged by any location |
| 2 | `isPotOnly` | `plants/potOnly.ts`, tests, fixtures | "Replant the plant…" and "Change the soil… repotted" are pot-only; "Add manure or compost" and "spotted leaves" are not; property: never throws, case and `\p{Cf}` don't change the answer |
| 3 | Sourced steps table | `plants/sourcedSteps.ts`, `diagnosis/kindwiseMap.ts`, tests | Guard: every step has source URL, name, checker, date; no product, dose or brand words; https RHS or extension host only. Lookup: "Nutrient deficiency" in any case matches; other names, `constructor`, `__proto__` don't |
| 4 | `treatmentView` with location | `plants/treatmentView.ts`, tests | Ground hides pot-only notes; pots and no answer show all; chemical untouched; property: output notes ⊆ input notes, unsure never turns sure |
| 5 | `getPlantPlan` location | `storage/plantsRepo.ts`, tests | Stored location read back; old scan without it → undefined; broken JSON → undefined |

### Phase 2: screens

| # | Task | Files | Test first |
|---|---|---|---|
| 6 | Plan component | `plants/components/TreatmentPlan.tsx`, tests | Sourced card shown for nutrient deficiency; hidden when rejected; check line not on healthy; all notes hidden → "no care steps"; source link has role `link` and label |
| 7 | Both routes pass location | `app/scan/treatment.tsx`, `app/plant/[id].tsx`, `__tests__/treatment-plan.test.tsx` | Scan → "In the ground" → no repot note; saved plant same; editing answers to a pot brings notes back |

### Phase 3: verify

| # | Task |
|---|---|
| 8 | `npx jest`, `npx tsc --noEmit`, `npx expo lint`; device checks into `.handoff/device-checklist.md` |
| 9 | Break-test report (global `CLAUDE.md` §3a.3). Report only |
| 10 | Offer the adversarial review (high risk); Sanket reads the diff |

### Order

| Parallel group | Tasks | Why |
|---|---|---|
| A | 0, 1, 2, 3 | Separate files |

| Sequential | Depends on | Why |
|---|---|---|
| 4 | 2, 3 | Uses both |
| 5 | 1 | Reads the answer |
| 6 | 0, 4 | Renders the view per the design |
| 7 | 5, 6 | Wires it up |
| 8–10 | all | Verification |

---

## Testing Plan

| Spec item | Where |
|---|---|
| Req 1 question, edge 1 old scans, edge 2 edited answers | flow tests, `treatment-plan.test.tsx` |
| Req 2 pot-only filter, edge 4 whole words | `potOnly.test.ts` |
| Edge 3 every note hidden | `TreatmentPlan.test.tsx` |
| Req 3 check line | `TreatmentPlan.test.tsx` |
| Req 5–7 sourced steps, edge 6 name change | `sourcedSteps.test.ts` |
| Edge 5 rejected, edge 7 unsure | `TreatmentPlan.test.tsx`, `treatment-plan.test.tsx` |
| Edge 8 200 % text | Component test for the stacked layout; device checklist |

**Property tests** (fast-check): `isPotOnly` never throws on any string; `treatmentView` for any notes, location and unsure flag returns only input notes and never turns unsure into sure.

**Device checks**: the ridge gourd case (outdoor, "In the ground") shows no repot notes; a houseplant keeps them; TalkBack on the new question and the source link; 200 % text on the "Which nutrient?" card.

---

## Deferred

- Sourced steps for a second problem (needs a spec change).
- Rebloom-written protocols (needs an expert reviewer).
- Day-7 reminder and check-in screen.
