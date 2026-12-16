# Screen Design: Treatment plan

**Date**: 2026-12-07
**Status**: approved
**Designer**: Claude (main agent)
**Critic**: design-critic agent
**Verdict**: PASSED (round 2, after its three last edits)
**AI Assets**: none. The user's own photo is the only picture.

**Spec**: `.planning/specs/treatment-plan.md`
**Tokens**: `app/src/theme/tokens.ts`. Every value below is a token name; no new colors, fonts or spacing.
**Prototype**: `.planning/design/screens/treatment-plan/prototype.html` (care text in it is example wording)
**Reused**: `ChevronLeftIcon`, `IconButton`, `Button`, `DemoTag`, the "We're not sure yet" box from Result, `PlantRow`.

Phone only, portrait locked: the 768 and 1440 breakpoints don't apply. Sizes: 375×667, 360×800, 390×844, 430×932, plus 200% text on the smallest.

---

## Screen Inventory

| # | Screen | Change | States |
|---|---|---|---|
| 1 | Treatment plan | replaces the placeholder | confident, chemical open, unsure, no notes, only chemical, healthy, demo, loading, error |
| 2 | My Plants row | becomes tappable | default, pressed |

## 1. Treatment plan

```
+-----------------------------------+
|  <        Treatment plan          |  header, stays put
+-----------------------------------+
| [photo]  Turiya                   |  64px photo, name or species
|          MOST LIKELY              |  not shown for healthy
|          Overwatering             |  title
|          From your scan on 7 Dec  |  saved plant only
|                                   |
| ( We're not sure yet ... )        |  only when unsure
|                                   |
| +-------------------------------+ |
| | Natural treatment             | |  section heading
| |  . note                       | |
| |  . note                       | |
| +-------------------------------+ |
| +-------------------------------+ |
| | Care and prevention           | |
| |  . note                       | |
| +-------------------------------+ |
| [ Chemical treatment       Show ] |  accentTint, closed
|                                   |
|  About this problem               |  no card
|  Kindwise description             |
+-----------------------------------+
```

**Layout**: header row, then one `ScrollView`. No bottom button: "Start treatment" is out of scope, and Result already holds Save.

| Part | Tokens |
|---|---|
| Screen | `colors.bg`, horizontal padding `spacing.lg`, gap `spacing.md` |
| Header | `type.bodyStrong`, back button `touchTarget` |
| Photo | 64px, `radius.sm`, `colors.photoBg` behind (same as `PlantRow`) |
| Plant name / species | `type.caption`, `colors.textSecondary`, as written (not uppercased) |
| "Most likely" | `type.label`, uppercase, `colors.textSecondary` (same as Result) |
| Problem name | `type.title`, no line limit, `maxFontSizeMultiplier={1.6}` |
| Scan date | `type.caption`, `colors.textSecondary` |
| Care card | `colors.surface`, 1px `colors.line`, `radius.md`, padding `spacing.lg` |
| Group title | `type.section` |
| Note | `type.body`, `colors.text`, 8px dot in `colors.primary` (`colors.accent` inside the chemical group) |
| Chemical group | `colors.accentTint` fill, no border, `radius.md`; header at least `touchTarget` high; title `type.section`, subtitle `type.small`, "Show"/"Hide" `type.chip` underlined, all `colors.accent` |
| Not-sure line in chemical | `type.bodyStrong`, `colors.accent` |
| Unsure box | `colors.warningBg`, 1px `colors.warning`, `radius.sm`; title `type.bodyStrong` in `colors.warning`, body `type.small` in `colors.text` |
| Safety line | `colors.surface`, 1px `colors.warning`, `radius.sm`, `type.bodyStrong`, `colors.text` |
| Empty message | `type.body`, `colors.text`, in a care card |
| Error | title `type.title`, `colors.text`; `Button` |
| Loading | `ActivityIndicator` in `colors.primary`, no visible text |
| About | `type.section` + `type.caption` in `colors.textSecondary`, no card |

Notes are dots, not numbers: Kindwise's lists have no order in time, so numbers would claim one.

**Hierarchy**: problem name, then what to do. The description comes last because the user already read a short line on Result.

### Copy

| Where | Text |
|---|---|
| Unsure title | We're not sure yet |
| Unsure body, with notes | These notes are for the most likely problem. A clearer photo may change it. |
| Unsure body, no notes | A clearer photo may change this answer. |
| Unsure, inside opened chemical | We're not sure this is the problem. |
| Species unsure (`isSpeciesUnsure`), Kindwise scans only | Species not sure. Demo scans show no species line |
| Scan date | From your scan on {date} |
| Unsure and healthy | Looks healthy, but the photo isn't clear enough to be sure. (as on Result) |
| Chemical header | Chemical treatment · "Products to handle with care" · Show / Hide |
| Safety line | Follow the product label. Keep it away from children and pets. |
| No notes at all | We don't have care steps for this one yet. |
| Only chemical | We don't have natural steps for this one yet. |
| Healthy and sure | Title "Looks healthy"; card "Nothing to treat" / "No signs of disease or pests in this photo." |
| Read failed | Couldn't open this plant · Try again |
| Feedback was "no" | You said this diagnosis wasn't right. (`type.caption`, `colors.textSecondary`, under the title). Chemical hidden; no "Nothing to treat" |

### States

| State | What the user sees | Trigger |
|---|---|---|
| Default | Title, care cards, closed chemical, About | Notes exist |
| Chemical open | Safety line, then notes | Tap the header |
| Unsure | Warning box above the cards | Result was unsure, or stored `low_confidence` |
| No notes | One card with the message; About if a description exists | Empty, missing or broken notes; demo scan |
| Only chemical | "We don't have natural steps for this one yet." card, closed chemical | Natural and prevention both empty |
| Healthy | `colors.healthyBg` card, its title in `colors.healthy` | Top candidate is healthy, sure |
| Healthy, unsure | Title and the warning box only. No green card, no "Nothing to treat" | Healthy with `low_confidence` |
| Demo | `DemoTag full` under the title | Demo diagnoser |
| Loading | Centered `ActivityIndicator`, label "Opening your plant" | Reading a saved plant |
| Error | Message and "Try again" | Database read failed |
| Not found | Goes to My Plants | Unknown or deleted plant id, unreadable result, or no scan and no plant id (deep link, app restart) |
| No photo | `colors.photoBg` square | Photo file missing |

Chemical is closed again each time the screen opens.

## 2. My Plants row

Same card as today, plus a chevron at the right in `colors.textSecondary` and the app's usual pressed feedback. The whole row is one button. A plant with no readable diagnosis keeps today's row: no chevron, not a button. The Remove control stays on unfinished scans only, as today.

Label: "{name}, {room}, saved {date}, {problem}, demo diagnosis. Opens treatment plan". A missing room is left out; "demo diagnosis" is said only for demo scans. The photo is not announced separately.

## Motion

None added. Chemical opens instantly, so there is nothing to reduce for `prefers-reduced-motion`. Screen changes use the stack default.

## Accessibility

- Contrast: all text pairs are existing token pairs (`text`/`surface`, `textSecondary`/`bg`, `accent`/`accentTint`, `warning`/`warningBg`, `healthy`/`healthyBg`).
- Problem name and group titles have `accessibilityRole="header"`.
- Chemical header: `accessibilityRole="button"`, `accessibilityState={{ expanded }}`, label "Chemical treatment, products to handle with care".
- Note dots are hidden from screen readers; each note is read as one item.
- Back is 44px and labelled "Back". Android Back does the same as the header button.
- 200% text: no fixed heights on text containers. When `fontScale` is above 1.3, the 64px photo sits above the text instead of beside it, and the title is capped at 1.6× so a long word like "Underwatering" does not split. Check on a 360px device.

## Not on this screen

Step dates, plan length, supplies, Natural/Chemical tabs, "Start treatment" and the day-7 line from artboard 08 (see the spec).
