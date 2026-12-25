# Adaptive recovery plan

Start from the 12 local treatment commits above origin/develop. No backend change.

1. Write failing tests for the decision table, timing, eligibility, migration, scan save, reopen, Today and adverse outcomes. Include generated observations and corrupt inputs.
2. Use an offline pure function for the question, actions, next date, history and stop conditions. Keep source links alongside the advice. Validate stored events against the same choices offered on screen.
3. Add nullable recovery history to the owning scan. Use a bound compare-and-set for writes. Reuse the existing plant save transaction and photo lifecycle.
4. Use the same plan card for new and saved results. Replace the Today placeholder with due and upcoming visits. Verify lint, typecheck, unit and integration tests. Record device checks and outstanding review.
