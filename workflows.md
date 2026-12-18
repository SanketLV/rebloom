# Rebloom workflows

How to develop, test, debug and deploy. Commands run from the repo root unless a folder is named. PowerShell users: replace `VAR=1 cmd` with `$env:VAR=1; cmd`.

## 1. First-time setup

```bash
cd app && npm install && cd ..
cd landing && npm install && cd ..
cp app/.env.example app/.env.local                      # fill EXPO_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY
cp supabase/functions/.env.example supabase/functions/.env   # local function secrets (fake plant.id)
npx -y supabase@3 start                                  # needs Docker running
```

## 2. Development (feature or fix)

1. `git fetch` and check `origin/develop` isn't behind `origin/main`. Branch from `origin/develop`: `feature/<slug>` or `fix/<slug>`.
2. Rate the risk (`review.md` §1).
3. Over 30 minutes of work: `/spartan:spec` → `/spartan:plan` (saved in `.planning/`). Screens: `product-designer` first.
4. Build test-first: failing test → code → green → refactor (`/spartan:build`).
5. Run the checks (§3). Medium/high risk: break-test and report findings; fix only what the user picks.
6. Review: `qa-engineer` or `/code-review`. Loop limits in `review.md` §5.
7. Update `decisions.md` / `memories.md` if a choice was made or a fact learned.
8. PR into `develop` (`/spartan:pr-ready`). The user merges.

Run the app: `cd app && npx expo start` (Expo Go 58 on Android; scan the QR code).

## 3. Testing and checks

| What | Command | When |
|---|---|---|
| App lint | `cd app && npm run lint` | every change in `app/` |
| App typecheck | `cd app && npm run typecheck` | every change in `app/` |
| App tests (unit + integration) | `cd app && npm test` | every change in `app/` |
| One test file | `cd app && npx jest src/scan/__tests__/<file>` | while working |
| Expo config health | `cd app && npx expo-doctor` | after dependency changes |
| Landing tests | `cd landing && npm test` | changes in `landing/` |
| Landing build + dist checks | `cd landing && npm run build` | changes in `landing/` |
| Supabase static checks | `node --test "supabase/tests/*.test.mjs"` | changes in `supabase/` |
| Database tests (pgTAP, RLS) | `npx -y supabase@3 test db` | migrations, policies, functions |
| Local API tests | `npx -y supabase@3 functions serve` then `node --test "supabase/tests/local/*.test.mjs"` | auth, Edge Functions |
| Dependency audit | `npm audit --omit=dev --audit-level=high` in `app/` and `landing/` | dependency changes, weekly in CI |
| Everything (pre-PR) | `npm run check` in `app/` | before every PR |

CI runs the same on every PR (`ci.yml`, PR #56) and the audit weekly (`security.yml`).

Property tests (`fast-check`) are required for high-risk logic: storage, sync, auth, money, deletions.

## 4. Debugging

1. **Reproduce** with a failing test before touching code (`superpowers:systematic-debugging` / `/spartan:debug`).
2. **Locate**: app logs in the Expo dev server terminal; Edge Function logs with `npx -y supabase@3 functions serve` locally, or Supabase dashboard logs for production (read only).
3. **Local backend state**: Studio at `http://127.0.0.1:54323`, Mailpit (sign-in codes) at `http://127.0.0.1:54324`, `npx -y supabase@3 db reset` to rebuild from migrations.
4. **Phone ↔ local stack**: use the computer's LAN address, not `localhost`. Android emulator: `10.0.2.2`.
5. **Fix the root cause** in the shared function every caller goes through, not in the one path the report names. Grep the callers.
6. A fake that passes while production fails means the fake is wrong: fix the fake to match the real contract too.
7. Write the lesson to `memories.md`; propose a `review.md` §6 rule if review should have caught it.

## 5. Deployment

Agents prepare; **the user runs production commands.**

| Target | How | Gate |
|---|---|---|
| Landing page | Merge to `main` → `landing-deploy.yml` builds, checks `dist/`, deploys the Worker | CI green on the PR |
| Database | `npx -y supabase@3 db push --remote --dry-run`, then without `--dry-run` | migration merged, `test db` green |
| Edge Function | `npx -y supabase@3 functions deploy <name>` from `D:\Projects\rebloom` | merged, local API tests green |
| Function secret | `npx -y supabase@3 secrets set NAME=…` | never in the repo or chat |
| App (internal test) | Expo Go from `npx expo start` today; EAS dev/preview builds once `eas.json` exists | — |
| App (stores) | `npx eas-cli@latest build --profile production`, then `npx eas-cli@latest submit` | production readiness checklist (`AGENTS.md` §6) |
| App (OTA fix) | `npx eas-cli@latest update --channel production` | JS-only change, same runtime version |

**After every deploy:** smoke test the changed path (landing: open the page and join with a `+test` address; function: one real call), then note the result in `memories.md`.

**Rollback:** landing — redeploy the previous commit from the Actions tab; database — a new fix-forward migration (never edit an applied one); function — redeploy the previous version from git; app — `eas update` republish the previous update.

## 6. Agent workflow

- Roles and collaboration rules: `AGENTS.md` §7. Agents: `.claude/agents/`.
- Parallel writers use separate worktrees under `.worktrees/` (gitignored).
- Session over 60 % context: `/spartan:context-save`; handoffs go to `.handoff/` (gitignored, local only).
