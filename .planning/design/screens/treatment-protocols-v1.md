# Screen Design: Treatment plan fit and sourced steps (v1)

**Date**: 2026-12-20
**Status**: draft
**Designer**: Claude (main agent)
**Critic**: not run yet
**AI Assets**: none

**Spec**: `.planning/specs/treatment-protocols-v1.md` · **Plan**: `.planning/plans/treatment-protocols-v1.md`
**Base**: `.planning/design/screens/treatment-plan.md`. Everything not named here stays as it is there.
**Tokens**: `app/src/theme/tokens.ts`. No new colors, fonts or spacing.
**Reused**: the question step of artboard 06, `CareCard`, `Message`, the "We're not sure yet" box.

Phone only, portrait. Check at 375×667 and at 200 % text on it.

---

## 1. Question: "Where is it growing?"

Fourth step of the questions flow, after "Has anything changed recently?" (plan D1). Same layout as the other three: bars show "4 of 4" (5 with Kindwise's own question), radio rows, "Not sure" text button, "See my diagnosis" on the last step.

| Option label | Result chip |
|---|---|
| Indoors in a pot | Indoors in a pot |
| Outdoors in a pot | Outdoors in a pot |
| In the ground | In the ground |

Last, not first: the three care questions already form a group, and location only changes the plan, not the diagnosis. Asked once per scan; "Edit answers" brings it back like the others.

## 2. Treatment plan

```
+-----------------------------------+
|  <        Treatment plan          |
+-----------------------------------+
| [photo]  Ridge gourd              |
|          MOST LIKELY              |
|          Nutrient deficiency      |
|                                   |
| ( We're not sure yet ... )        |  only when unsure
|                                   |
| +-------------------------------+ |
| | Which nutrient?               | |  new, nutrient deficiency only
| |  . First check watering ...   | |
| |  . Older leaves pale yellow   | |
| |    first ...: likely nitrogen | |
| |  ...                          | |
| |  Source: RHS                  | |  link, opens the browser
| +-------------------------------+ |
| +-------------------------------+ |
| | Natural treatment             | |  pot-only notes hidden
| +-------------------------------+ |  for "In the ground"
| +-------------------------------+ |
| | Care and prevention           | |
| +-------------------------------+ |
| [ Chemical treatment       Show ] |
|                                   |
|  Check again in 7 days. If new    |  new, every problem
|  leaves still look wrong, scan    |
|  again.                           |
|                                   |
|  About this problem               |
+-----------------------------------+
```

### "Which nutrient?" card

| Part | Spec |
|---|---|
| Card | Same as `CareCard`: `colors.surface`, `colors.line` border, `radius.md`, padding `spacing.lg`, gap `spacing.md` |
| Heading | "Which nutrient?", `type.section`, role `header` |
| Steps | `Notes` rows with `colors.primary` dots, `type.body`. Each says "likely", never sure |
| Source | "Source: RHS", `type.small`, `colors.primary`, underlined. Role `link`, label "Source: RHS, Nutrient deficiencies. Opens in your browser." `minHeight: touchTarget`, left-aligned, wraps |

Above "Natural treatment": it says what to check before anything is bought. The source opens the fixed URL from `sourcedSteps.ts`; offline, the browser shows its own message (spec edge 8).

### Check line

"Check again in 7 days. If new leaves still look wrong, scan again." `type.body`, `colors.text`, no card, padding `spacing.xs` like "About this problem". Below the chemical group, above "About this problem". Shown whenever the result is not healthy, also with the "no care steps" message and when rejected.

## 3. States

| State | What shows |
|---|---|
| No location (old scan, or "Not sure") | Every Kindwise note, as today |
| In a pot (indoors or outdoors) | Every Kindwise note |
| In the ground | Pot-only notes gone from Natural and Care; Chemical unchanged |
| In the ground, every gentle note pot-only | "We don't have natural steps for this one yet." (existing), then Chemical |
| In the ground, every note pot-only, no chemical | "We don't have care steps for this one yet." Never an empty card |
| Unsure | "We're not sure yet" box on top; "Which nutrient?" still shown, still "likely" |
| Rejected | "Which nutrient?" hidden, like Chemical |
| Healthy | No "Which nutrient?", no check line |
| Other problem | No "Which nutrient?"; check line shown |
| 200 % text | Card text and the source link wrap; nothing has a fixed height |

## 4. Accessibility

- Question options keep `radio` role and labels from the existing step.
- "Which nutrient?" is a `header`; the source is one `link` with a full label.
- The check line is plain text, read in order after the care groups.
- No color-only meaning added.
