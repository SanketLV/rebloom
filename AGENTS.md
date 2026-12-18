# Rebloom engineering rules

Coding standards and engineering rules for every person and agent working in this repo. `CLAUDE.md` loads this file.

| File | What it holds |
|---|---|
| `AGENTS.md` (this file) | Standards, rules, agent roles. Changes need the user's yes. |
| `memories.md` | Facts and context that are not obvious from the code. |
| `decisions.md` | Technical decisions and iteration cycles, newest first. |
| `workflows.md` | How to develop, test, debug and deploy. |
| `review.md` | Risk scale, what counts as a failure, how to report. |
| `references/` | Verified external docs and in-repo sources. |
| `app/AGENTS.md`, `supabase/README.md` | Rules for the Expo app and the backend. They win inside their folder. |

When two rules conflict, the more specific one wins: folder rules > this file > global rules. The user's word in chat beats all of them.

## 1. Ground rules

- **Ask first** before any payment or deletion (see `CLAUDE.md`). One yes covers one action.
- **Production** changes only through reviewed, merged migrations and `db push --remote`. Agents never run production deploys: they hand the command to the user.
- **Git**: branch from `origin/develop`, PRs into `develop`. No co-author trailers, no "Generated with" lines.
- **Spec first** for anything over 30 minutes: `.planning/specs/` then `.planning/plans/`. Rate the risk (`review.md` §1) in the spec header.
- **TDD**: a failing test first, also for bug fixes. A task is done only when unit and integration tests pass.
- **Smallest change that works.** Reuse what the repo has before adding code. No new dependency for what a few lines can do.

## 2. Coding standards

**TypeScript**
- `strict` stays on. No `any`, no `!` non-null assertions, no `@ts-ignore`. Use `unknown` and narrow it.
- Code is `camelCase`, SQL and JSON over the wire are `snake_case`. Convert at the boundary (`src/backend/`).
- Every time is UTC (`TIMESTAMPTZ`, ISO 8601 with `Z`). Convert to local only for display.
- Comments say *why*, not *what*. Don't delete existing comments you weren't asked to change.

**Expo / React Native**
- Look up Expo APIs in the SDK 58 docs (`references/README.md`), never from memory.
- Add packages with `npx expo install`, never `npm install <pkg>`.
- Routes only in `src/app/`. Components, hooks and logic live outside it.
- Hex colors only in `src/theme/tokens.ts` (a test enforces it). Use tokens for spacing, radius and type too.
- Android Back must always lead somewhere. No screen without a way out.

**Data**
- SQL values are always bound parameters. Never build SQL from strings.
- Every file the app writes has a DB owner and a cleanup path after a crash.
- Normalize user text before validating or comparing (strip `\p{Cf}`, trim, case- and accent-insensitive).
- Photos leave the phone resized to 800 px with no location metadata.

**Backend**
- The app reaches Supabase only through `app/src/backend/` (a test enforces the importer list).
- Every app table: owner-only RLS, no `using (true)`. New functions are revoked from `public, anon, authenticated`. `supabase test db` enforces both.
- Secrets live only in Edge Function secrets or local `.env` files that are gitignored. Never in the app bundle or the repo.

**Errors**
- Users see plain words and a way to recover, never a raw error, status code or stack.
- A `catch` resets state to a safe default. Logs never hold tokens, emails or data URLs (Edge Functions use `logSafe`).
- Combining signals never raises confidence above the weakest input.

## 3. SOLID, applied here

| Principle | What it means in Rebloom | Example already in the code |
|---|---|---|
| Single responsibility | One module owns one thing; nobody else touches it. | `src/backend/session.ts` is the only module that reads or changes the session. |
| Open/closed | Add behaviour behind an existing seam, don't edit every caller. | `src/diagnosis/engine.ts` is the one swap point for diagnosers. |
| Liskov substitution | A fake must keep the real contract, including its errors. | `fakeDiagnoser`, the fake plant.id server. The Kindwise bug of 2026-12-05 came from a fake that was looser than the real API. |
| Interface segregation | Small props and small module APIs. Pass what a component uses, not the whole object. | Repositories in `src/storage/` expose per-use methods. |
| Dependency inversion | Screens depend on services and interfaces, not on Supabase or native modules. | `src/backend/` and `src/testing/` fakes swapped in by `jest.setup.ts`. |

Don't add an interface with one implementation or a factory with one product. SOLID serves testability here, not ceremony.

## 4. Testing standard

- **Unit** tests for logic, **integration** tests for anything crossing a boundary (SQLite, file system, Supabase, navigation, Edge Functions).
- Native modules use the fakes in `app/src/testing/`. Tests never touch production or spend Kindwise credits.
- **High-risk** changes (`review.md` §1) add property tests with `fast-check` and get an adversarial review offered.
- After a feature is green: break-test it (bad input, offline, double tap, killed app, permission denied, expired session) and **report** findings. Fix only what the user picks.
- A flaky test is a bug. Fix or quarantine it with a linked issue, never retry until green.

## 5. Accessibility standard (WCAG 2.2 AA, mapped to mobile)

Every screen, before it ships:

- [ ] Every control has `accessibilityRole` and `accessibilityLabel`. Icon-only buttons too.
- [ ] Touch targets at least 44×44 pt (iOS) / 48×48 dp (Android). Use `hitSlop` when the visual is smaller.
- [ ] Text contrast at least 4.5:1, large text and icons 3:1. Check token pairs, not single colors.
- [ ] Text scales with the system font size up to 200 % without clipping. No fixed heights on text containers.
- [ ] Color is never the only signal (add an icon or words to statuses).
- [ ] Progress, errors and results are announced: `AccessibilityInfo.announceForAccessibility` on iOS, `accessibilityLiveRegion` on Android.
- [ ] Focus order follows the visual order. Modals and sheets trap focus and return it on close.
- [ ] Motion respects Reduce Motion (`AccessibilityInfo.isReduceMotionEnabled`).
- [ ] Every state is designed: loading, empty, error, success, long text.

Checked by: unit tests on roles and labels, the `qa-engineer` agent, and a TalkBack/VoiceOver pass on the device checklist.

## 6. Production readiness standard

A release to the stores needs every box ticked. Items marked *open* are known gaps (see `memories.md`).

**Quality**
- [ ] CI green on the release commit: lint, typecheck, app tests, landing tests, Supabase tests, security checks.
- [ ] Device checklist run on a real Android and iOS device (`.handoff/device-checklist.md`).
- [ ] Main flows work offline or fail with a clear message; no endless spinner.
- [ ] Local DB migrations tested from every released schema version.

**Security and privacy**
- [ ] No secrets in the bundle (`guards.test.ts`); RLS tests green; `npm audit` has no high or critical issue in runtime dependencies.
- [ ] Privacy page lists every processor (Supabase, Kindwise, Gmail SMTP) and matches what the app does.
- [ ] Account deletion works end to end.

**Operations**
- [ ] `eas.json` with development, preview and production profiles. *(open)*
- [ ] Crash and error reporting in release builds. *(open)*
- [ ] Own domain and transactional email sender. *(open, needed before store release)*
- [ ] Supabase on a plan that doesn't pause; backups known. *(open: free plan with keep-alive)*
- [ ] Kindwise contract beyond the trial and data terms accepted. *(open: trial ends about 2027-01-02)*
- [ ] Rollback path written for each release: EAS Update rollback, previous migration fix-forward, previous Worker version.

## 7. Agent roles and collaboration

Five roles, defined in `.claude/agents/`. Use them as subagents, or as hats one session wears in order.

| # | Role (agent) | Owns | Hands off |
|---|---|---|---|
| 1 | Product designer (`product-designer`) | Flows, screen specs, every state, tokens, a11y by design | Screen spec in `.planning/design/screens/` |
| 2 | Mobile engineer (`mobile-engineer`) | `app/` code and its tests | Green branch + notes for QA |
| 3 | Backend engineer (`backend-engineer`) | `supabase/` migrations, RLS, Edge Functions, `app/src/backend/` | Migration + pgTAP and local API tests |
| 4 | QA engineer (`qa-engineer`) | Test gaps, break-tests, a11y audit, review per `review.md` | Numbered findings, worst first |
| 5 | Release engineer (`release-engineer`) | CI, build config, release checklist, deploy commands | Release notes + commands for the user to run |

**Collaboration rules**
1. **Flow**: designer → (backend ∥ mobile) → QA → release. Backend and mobile may run in parallel only when the API contract is written in the spec first.
2. **One writer per file set.** Two agents never edit the same files at the same time. Parallel writers use separate worktrees.
3. **Handoffs are files, not chat**: spec, plan, screen spec, findings, release notes. Each names what is done, what is open, how to verify.
4. **The builder never approves its own work.** QA (or a person for high risk) reviews. Loop limits from `review.md` §5 apply.
5. **Disagreement**: state the problem, give 2–3 options with a recommendation, let the user decide. Record it in `decisions.md`.
6. **Escalate to the user** for: payments, deletions, production deploys, new dependencies with native code, anything that changes what data leaves the phone.
7. Every agent reads `memories.md` before starting and adds a line when it learns something non-obvious.

## 8. Definition of done

- Spec requirement met and its tests pass.
- `npm run lint`, `npm run typecheck`, `npm test` green in `app/` (and `landing/` or `supabase/` checks if touched).
- Accessibility and security boxes ticked for the touched screens.
- `decisions.md` updated when a choice was made; `memories.md` when a fact was learned.
- PR into `develop` with what changed, why, how it was tested, risk level.
