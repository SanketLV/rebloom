# Spec: Treatment plan

**Created**: 2026-12-07
**Status**: draft
**Author**: Sanket
**Epic**: none (follows `kindwise-diagnosis`; followed by the day-7 check reminder)
**Risk**: high (a local database migration and a change to what removing a scan removes; otherwise the danger is advice that reads as certain, or a chemical used carelessly)

**Sources**: artboard "08 Treatment" on the design canvas "Rebloom App Screens" · `.planning/specs/kindwise-diagnosis.md` (care notes are stored for this spec) · `review.md`

---

## Problem

Someone with a sick plant spends one of 3 free monthly scans and learns what is wrong, but not what to do. "See treatment plan", the main button on a confident result, opens a placeholder. Kindwise's care notes are stored with every scan and no screen shows them. Saved plants cannot be opened at all.

## Goal

From a scan result or a saved plant, the user reaches the care notes for the diagnosed problem in one tap. The placeholder is gone. When there are no notes, or the diagnosis is unsure, the screen says so.

## User Stories

- As an owner of a sick plant, I want to see what to do right after the scan, so I can start treating it.
- As an owner treating a plant over several days, I want to open the steps again from My Plants, so I don't have to remember them or scan again.

## Requirements

### Must have

1. The treatment plan screen replaces the placeholder, reached from "See treatment plan" and "See treatment plan anyway".
2. Tapping a saved plant in My Plants opens the plan of that plant's latest scan.
3. The plan is for the top problem **after** the user's answers re-ranked it, the same one the Result screen and the My Plants row name.
4. The screen shows the problem name under "Most likely" (not for healthy), the plant name (saved plant) or species (Kindwise scans only; "Species not sure" when it is unsure), the scan date for a saved plant, and Kindwise's description when there is one.
5. Care notes in this order, each group shown only if it has text:
   1. Natural treatment (Kindwise `biological`)
   2. Care and prevention (Kindwise `prevention`)
   3. Chemical treatment (Kindwise `chemical`): closed until tapped, with "Follow the product label. Keep it away from children and pets." shown above the notes.
6. Notes are shown as Kindwise wrote them, as plain text. We add no advice of our own.
7. No notes for the problem: "We don't have care steps for this one yet."
8. Unsure result: "We're not sure yet" appears above the notes. This holds when opened from a saved plant too, using the stored `low_confidence` flag. A plan is never shown as more certain than its result.
9. Healthy plant: "Looks healthy" and no care groups. An unsure healthy result never says there is nothing to treat.
10. Demo scans keep the "Demo diagnosis" badge on this screen.
11. Back (header and Android) returns to where the user came from: Result or My Plants.
12. Accessibility: touch targets at least 44px; group titles are headings; the chemical control announces open or closed; a saved plant row is a button whose label names the plant and says it opens the plan.

### Nice to have

- Built: if the user said `no` to the problem on top (the answer stays with that problem when edited answers re-rank), the plan says "You said this diagnosis wasn't right.", hides chemical treatment, and a healthy result no longer says there is nothing to treat.

### Out of scope

- Reminders and the day-7 check.
- "Start treatment", ticking off steps, progress.
- Step timing, plan duration and the "You'll need" list.
- Writing, rewriting or translating advice ourselves.
- The full plant detail screen, and editing or deleting a saved plant.

### Differences from artboard 08

The design shows dated steps, "5 steps · about 2 weeks", a supplies list, Natural/Chemical tabs and "Start treatment" with a day-7 promise. Kindwise returns three lists of plain text with no order in time, duration or supplies, so those parts cannot be built from real data. This version keeps the title, header layout and card style, and replaces the tabs with the three groups above.

## Data Model

No new tables or columns. Migration 3 sets live, plant-less `done` scans back to `ready`, so scans that feedback had hidden reappear in My Plants; removing an unsaved scan also soft-deletes its feedback. Already stored on the phone:

| Where | Used for |
|---|---|
| `scans.treatment` | JSON `{ "<disease id>": { prevention, biological, chemical } }` |
| `scans.final_result` | Ranked candidates; each Kindwise one carries its `disease` (id, name, description) |
| `scans.low_confidence` | The unsure line for saved plants |
| `scans.plant_id` | Saved plant to its latest live scan |

Soft-deleted plants and scans are never shown.

## API Changes

None. The `diagnose` function already returns the care notes. The screen works offline.

## UI Changes

- **Treatment plan** (`app/src/app/scan/treatment.tsx`): the screen above. It scrolls; the header stays.
- **My Plants**: saved plant rows become tappable.
- Opening the plan from a saved plant must not start a scan session; the plan step chooses the route.

## Edge Cases

1. Kindwise sent no notes, or empty lists, for the top problem: the "no care steps" message.
2. Only chemical notes exist: say there are no natural steps; the chemical group stays closed.
3. A demo scan, or a candidate without a Kindwise disease: the "no care steps" message.
4. Stored JSON is broken, missing or the wrong shape: the "no care steps" message, no crash.
5. The answers moved a different problem to the top: notes follow the new top.
6. A saved plant with no scan or an unreadable result is not tappable. A deleted or unknown plant id, or the screen opened with neither a scan nor a plant (deep link, app restart), returns to My Plants with no endless spinner.
7. The database read fails: an error message with a way back.
8. Very long notes, many items, or 200% text on a small screen: everything scrolls, nothing is cut off.
9. Double tap on a button or row: the screen opens once.
10. Notes containing markup or links: shown as text, nothing becomes tappable.

## Testing Criteria

**Happy path**
- Confident sick result, "See treatment plan": problem name, natural and prevention notes, chemical group closed; tapping it shows the safety line and notes. Back returns to the result.
- Save the scan, tap the plant in My Plants: the same problem and notes. Back returns to My Plants.
- Works with the network off.

**Edge cases**
- One test for each of edge cases 1–7, 9 and 10.
- Unsure result: the unsure line shows from both entry points.
- Healthy saved plant: "Looks healthy", no care groups.
- Property test (fast-check): for any stored treatment and result JSON, the screen's data function never throws, only returns notes belonging to the top disease, and never drops the unsure flag.
- Device check (Android, and iOS when available): 200% text, screen reader on the chemical control.

## Dependencies

- `kindwise-diagnosis` (merged): care notes returned and stored.
- PR #45 (`fix/result-save-visible`) merged before the build starts, because it changes the same result screen.
- No new packages expected.
