# Plan: Treatment plan

**Spec**: `.planning/specs/treatment-plan.md`
**Design**: `.planning/design/screens/treatment-plan.md`
**Epic**: none
**Created**: 2026-12-07
**Status**: draft
**Stack**: Expo SDK 58 app only. No backend, database migration or new package.
**Risk**: medium

**Before building**: branch `feature/treatment-plan` from `origin/develop` (PR #45 is merged), commit the spec, design and this plan there, and read the SDK 58 Expo Router docs (`app/AGENTS.md`).

---

## Architecture

```
scan/treatment.tsx  (session)  ─┐
                                ├─> treatmentView()  ─> <TreatmentPlan>
plant/[id].tsx  (getPlantPlan) ─┘      (pure)             (display only)
```

Two thin routes, one pure function that decides **what** to say, one component that shows it. The scan route stays inside the scan modal so Back returns to Result. The saved-plant route is outside it, so opening a plant starts no scan session.

### Components

| Component | Type | Purpose |
|---|---|---|
| `treatmentView` | Pure function | Candidates + notes + unsure flag → title, groups, messages |
| `isUnsure` | Helper | One unsure rule for Result and the plan |
| `getPlantPlan` | Repository read | A saved plant and its latest live scan |
| `TreatmentPlan` | Component | Header, title block, care cards, chemical group, about |
| `/scan/treatment` | Route | Plan for the scan on screen |
| `/plant/[id]` | Route | Plan for a saved plant: loading, error, not found |

### New files (`app/src/`)

| File | Purpose |
|---|---|
| `plants/treatmentView.ts` | The pure function |
| `plants/components/TreatmentPlan.tsx` | The screen's content |
| `app/plant/[id].tsx` | Saved-plant route |
| `plants/__tests__/treatmentView.test.ts` | Unit and property tests |
| `plants/__tests__/TreatmentPlan.test.tsx` | Component states |
| `__tests__/treatment-plan.test.tsx` | Both entry points end to end |

### Files to change (`app/src/`)

| File | Change | Why |
|---|---|---|
| `diagnosis/confidence.ts` | Add `isUnsure(result, diagnosis)` | Plan must never be surer than Result |
| `app/scan/result.tsx` | Use `isUnsure`; open the plan once per tap | Shared rule; edge 9 |
| `app/scan/treatment.tsx` | Replace the placeholder | Requirement 1 |
| `storage/plantsRepo.ts` | Add `getPlantPlan` | Requirement 2 |
| `app/_layout.tsx` | Register `plant/[id]` **inside** `Stack.Protected guard={seen}` | Otherwise a deep link skips onboarding |
| `components/icons.tsx` | Add `ChevronRightIcon` | Row affordance |
| `plants/components/PlantRow.tsx` | Button with label and chevron when it has a diagnosis | Requirements 2, 12 |
| `app/(tabs)/plants.tsx` | Open `/plant/[id]`, once per tap | Requirement 2 |
| `__tests__/navigation.test.tsx` | `/scan/treatment` with no scan now goes to My Plants (lines 90, 139) | Edge 6 |
| `__tests__/scan-flow.test.tsx` | Placeholder test becomes a real one (line 358) | Requirement 1 |

### Key rules for the code

- **Notes lookup uses own properties only** (`Object.prototype.hasOwnProperty.call(treatment, id)`). A stored id such as `constructor` must not reach `Object.prototype`.
- Top problem = first of the ranked candidates: `session.state.result` for a scan, `final_result` for a saved plant.
- Unsure for a saved plant = the stored `low_confidence`; if the value is missing or not `0`, treat it as unsure.
- Title is `candidateName(top)`; healthy is `conditionId === 'healthy'`.
- Notes are rendered in `<Text>` only: no link detection, no markdown.
- Colors, spacing and type come from `theme/tokens.ts`.
- Title: `maxFontSizeMultiplier={1.6}`; stack the photo above the text when `useWindowDimensions().fontScale > 1.3`.

---

## Tasks

Each task is one commit, test first (red, then green).

### Phase 1: data and rules

| # | Task | Files | Test first |
|---|---|---|---|
| 1 | Move the unsure rule into `isUnsure` and use it on Result | `diagnosis/confidence.ts`, `app/scan/result.tsx`, `diagnosis/__tests__/confidence.test.ts` | Unsure photo stays unsure after answers lift it over 50% |
| 2 | `treatmentView` | `plants/treatmentView.ts`, `plants/__tests__/treatmentView.test.ts` | Groups, only-chemical, no notes, healthy, unsure healthy, no disease, `constructor` id, property test |
| 3 | `getPlantPlan` | `storage/plantsRepo.ts`, `storage/__tests__/plantsRepo.test.ts` | Latest live scan; deleted plant or scan, unknown id, unreadable result → `null`; broken notes → empty |

### Phase 2: screens

| # | Task | Files | Test first |
|---|---|---|---|
| 4 | `TreatmentPlan` component | `plants/components/TreatmentPlan.tsx`, `plants/__tests__/TreatmentPlan.test.tsx` | Chemical closed, opens with safety line, `expanded` state; unsure line inside chemical; headings; Demo tag; markup shown as text |
| 5 | Scan route | `app/scan/treatment.tsx`, `__tests__/scan-flow.test.tsx`, `__tests__/navigation.test.tsx` | Shows top problem after answers; Back → Result; no session → My Plants; species line rules |
| 6 | Saved-plant route | `app/plant/[id].tsx`, `app/_layout.tsx`, `__tests__/treatment-plan.test.tsx` | Loading, shows plan and scan date, read failure → Try again works, unknown id → My Plants, blocked before onboarding, works with `fetch` failing |
| 7 | Tappable plant row | `components/icons.tsx`, `plants/components/PlantRow.tsx` | Button label (room left out when empty, "demo diagnosis" when demo); no diagnosis → not a button |
| 8 | My Plants opens the plan | `app/(tabs)/plants.tsx`, `__tests__/my-plants.test.tsx` | Tap opens `/plant/[id]`; double tap opens once; Back → My Plants |
| 9 | Double tap on Result's plan buttons | `app/scan/result.tsx`, `__tests__/scan-flow.test.tsx` | Both buttons open one screen |

### Phase 3: verify

| # | Task |
|---|---|
| 10 | `npx jest`, `npx tsc --noEmit`, `npx expo lint`; add device checks to `.handoff/device-checklist.md` |
| 11 | Break-test report (global `CLAUDE.md` §3a.3). Report only; fix nothing until agreed |

### Order

| Parallel group | Tasks | Why |
|---|---|---|
| A | 1, 2, 3 | Separate files |

| Sequential | Depends on | Why |
|---|---|---|
| 4 | 2 | Renders its output |
| 5 | 1, 4 | Needs the rule and the component |
| 6 | 3, 4 | Needs the read and the component |
| 7 | none | Row only |
| 8 | 6, 7 | Route and button must exist |
| 9 | 5 | Same screen and test file |
| 10, 11 | all | Verification |

---

## Testing Plan

| Spec item | Where |
|---|---|
| Edge 1 no or empty notes; 2 only chemical; 3 demo or no disease | `treatmentView.test.ts` |
| Edge 4 broken stored JSON | `plantsRepo.test.ts` |
| Edge 5 answers change the top | `scan-flow.test.tsx` |
| Edge 6 missing plant, no session | `treatment-plan.test.tsx`, `navigation.test.tsx` |
| Edge 7 read failure | `treatment-plan.test.tsx` |
| Edge 8 long notes, 200% text | Component test for the stacked layout; device checklist |
| Edge 9 double tap | `my-plants.test.tsx`, `scan-flow.test.tsx` |
| Edge 10 markup and links | `TreatmentPlan.test.tsx` |
| Unsure from both entry points | `scan-flow.test.tsx`, `treatment-plan.test.tsx` |
| Offline | `treatment-plan.test.tsx` |

**Property test** (fast-check, in `treatmentView.test.ts`): for any candidates, any notes map (including keys such as `__proto__` and `constructor`) and any unsure flag, the function never throws, returns only notes stored under the top disease id, and never turns unsure into sure.

**Device checks**: 200% text on a 360px screen with "Underwatering"; TalkBack on the chemical control and on a plant row; Android Back from both entry points.

---

## Deferred

- The "You said this diagnosis wasn't right" line (spec nice-to-have): it needs a feedback read on both paths. Add when someone asks for it.
- The "water excess or uneven watering" → "Overwatering" title mismatch: check against a real scan's notes before release.
