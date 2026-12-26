# Rebloom memories

Knowledge and context that the code doesn't show. Read before starting work; add a dated line when you learn something non-obvious. Remove lines that stop being true. Decisions go in `decisions.md`, procedures in `workflows.md`.

Format: `- YYYY-MM-DD: fact. (source)`

## Product

- 2026-12-25: The ridge gourd scan returned a generic nutrient deficiency suggestion (0.463), no nutrient subtype and water deficiency as another possibility. A follow-up needs observations beyond the scan. See the Kindwise probe in .planning/plans/treatment-protocols-v1.md.

- Rebloom is a plant-care app: scan a sick plant, get a diagnosis, follow a treatment plan, watch it recover over 7 days. Product docs live in Notion ("AI Plant Doctor App"); screens in the "Rebloom App Screens" design canvas. (references/README.md)
- 3 free scans a month per account, counted on the server. Failed and not-a-plant scans don't count. (app/README.md)
- Every demo result from `fakeDiagnoser` carries a **Demo** tag so it is never mistaken for a real one. (app/README.md)

## Stack facts

- One repo: `app/` (Expo SDK 58, Expo Router, TS strict), `landing/` (React + Vite, Cloudflare Worker `rebloom-landing`), `supabase/` (one project `rebloom`, ref `vhxcgmupopeochwvmwcv`, us-east-1, Postgres 17, free plan).
- Android and iOS only. Web is unsupported because local SQLite needs extra setup there. (app/README.md)
- `@supabase/supabase-js` is pinned to an exact version: `session.ts` depends on how it saves sessions. Re-read `GoTrueClient` internals before upgrading. (app/README.md)
- The Kindwise key lives only in the `diagnose` Edge Function. `guards.test.ts` fails if `app/src` mentions it.
- Fonts: Bricolage Grotesque (headings) + Figtree (body). One family name per weight, because Android ignores `fontWeight` on custom fonts.

## Gotchas learned the hard way

- 2026-12-26: A scan reopened during a plant save can submit a second save with stale answers or another initial confirmation. Once that scan has a recovery journal, duplicate plant saves update the plant name and room while preserving the scan context and original schedule. (PR #68)

- 2026-12-26: A standalone recovery write on the same SQLite connection can join an open scan transaction and get rolled back after the app reports success. Use the scan save queue for standalone check-ins and keep the initial entry within the plant save transaction. (PR #68)

- 2026-12-05: plant.id rejects `similar_images=false` (only `true` is valid; omit it). The local fake accepted it and hid the bug. Probe a real upstream once before trusting a fake. (PR #38)
- 2026-12-07: Expo Go on the user's Android phone shares storage between copies with different slugs. Never run a test copy or a fake backend on that phone; give a device checklist for the real app instead.
- Production deploys (`functions deploy`, `db push --remote`) are blocked for agents by the auto-mode classifier. Hand the command to the user. Run them from `D:\Projects\rebloom`, or the entrypoint isn't found.
- In Supabase CLI v3, `migration list`, `db diff`, `db push` act on the **local** stack unless given `--remote`.
- Agent tooling: `\u` escapes in tool parameters may be decoded to literal characters. Build backslashes with `chr(92)` when a file must stay ASCII.
- FLUX schnell (local image gen): same seed + near-identical prompt gives a matching before/after pair; img2img doesn't.

## Open items (check before planning)

- Kindwise trial ends about 2027-01-02. Its terms grant an irrevocable licence on user photos (§17.5) and bar building a similar system (§17.3.3), which affects the own-model roadmap. Consent (vs a notice) is undecided.
- No own domain yet. Sign-in codes go through Gmail SMTP from the project address; a domain and transactional sender are needed before the store release.
- No `eas.json`, no crash reporting yet.
- Device checklists not run: scan-diagnosis (Task 34), Kindwise, accounts. See `.handoff/device-checklist.md`.
- 2026-12-18: `npm audit --omit=dev` in `app/` reports 1 critical + 4 high, all in build tooling (cross-spawn, node-forge, ws, zod via Expo CLI/Metro). `npm audit fix` (non-breaking) is available. `landing/` is clean.
- 2026-12-18: PR #56 (`feature/ci-pr-checks`) added `ci.yml`: app, landing and Supabase tests on every PR. Merged 2026-12-18.
- 2026-12-18: `origin/main` has 15 commits that `origin/develop` lacks. Check before cutting a branch from develop.
- 2026-12-18: GitHub secret scanning, push protection and Dependabot alerts are off on the public repo.

## People and accounts

- The user (repo owner, SanketLV) merges PRs themselves and tests on an Android phone with Expo Go 58.
- Project email `rebloom.plant@gmail.com`: privacy contact, Google consent-screen support, SMTP sender. Never put a personal address in copy.
- The user types passwords and app passwords into dashboards themselves. Never ask for them.
