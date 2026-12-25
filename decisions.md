# Rebloom decisions

Technical decisions and iteration cycles, newest first. A decision is never edited away: when it changes, add a new entry that supersedes the old one and mark the old one `Superseded by D-NN`.

## How to record

**Decision** (lightweight ADR):

```markdown
### D-NN: Title (YYYY-MM-DD) — Accepted | Superseded by D-NN
- Context: what forced a choice.
- Options: A, B, C (one line each).
- Decision: what we picked and who decided.
- Consequences: what gets easier, what gets harder, what to revisit and when.
```

**Iteration cycle** (one per feature or fix that went through review rounds):

```markdown
### I-NN: Feature (YYYY-MM-DD → YYYY-MM-DD) — Risk: low | medium | high
- Spec / plan: links.
- Rounds: R1 n findings (fixed x, deferred y) → R2 … (max 3, review.md §5).
- Outcome: merged in PR #, or stopped and why.
- Lesson: the rule added to review.md §6, if any.
```

---

## Decisions

### D-14: Local recovery journal and guided follow-ups (2026-12-25) — Proposed for review
- Context: the ridge gourd scan returned generic feeding and repotting notes. A gardener needs a concrete first step, an observable outcome and a way to change course.
- Decision: use a versioned set of local rules for the first seven care topics. Record the selected observations and actions on the owning scan. Only confirm a product the person says matches the conditions. A check never authorises a repeat application. Today shows when to look again. An optional camera overlay compares a plant with the saved scan without taking another picture.
- Consequences: no extra scan credit or server work. People judge the change themselves. Day 2, 3 and 7 are prompts to observe. No automated cure claim. Keep a reader for journal v1 when changing the rules. Device, independent code and horticultural review remain open.
- Details: [.planning/specs/adaptive-recovery.md](.planning/specs/adaptive-recovery.md).

### D-13: Claude checks the sourced steps against their page (2026-12-20) — Accepted
- Context: treatment-protocols-v1 requirement 7 says Sanket compares each sourced step with its page and is recorded as checker.
- Options: A) Sanket checks; B) Claude checks the page text line by line, Sanket reads the diff.
- Decision: B, at Sanket's request. Checked against the RHS "Nutrient deficiencies" page text on 2026-12-20; recorded as "Claude, at Sanket's request". Four lines were reworded to match the page, one added ("signs look alike"), and the draft's "simple test kit" claim was dropped (not in the page text).
- Consequences: faster, but the check is by the same author as the wording. The high-risk diff read by a person still applies. A second problem's steps get their own check.

### D-12: Project operating files at the repo root (2026-12-18) — Accepted
- Context: rules, context, decisions and workflows were spread over CLAUDE.md, READMEs, private agent memory and chat.
- Decision: `AGENTS.md`, `memories.md`, `decisions.md`, `workflows.md`, `references/` at the root; five role agents in `.claude/agents/`. CLAUDE.md imports AGENTS.md only, so the rest costs no context until read.
- Consequences: one place per kind of knowledge. Keep them short; prune stale lines.

### D-11: Native GitHub security features over extra scanners (2026-12-18) — Proposed
- Context: the repo is public and secret scanning is off.
- Options: A) gitleaks in CI; B) GitHub secret scanning + push protection + Dependabot alerts (free on public repos); C) both.
- Decision: B, plus a scheduled `npm audit` workflow. Turning B on is a repo setting and needs the user's yes.
- Consequences: secrets are blocked before they land. Revisit if the repo goes private.

### D-10: CI runs every test on each PR, no path filters (2026-12-18) — Accepted (PR #56, merged)
- Decision: `ci.yml` jobs app, landing, supabase are required checks. No path filters, because a required check that never starts blocks the merge.

### D-09: Kindwise (plant.id) for diagnosis through an Edge Function (2026-11) — Accepted
- Context: no on-device model yet.
- Decision: the `diagnose` function is the only holder of `KINDWISE_API_KEY`; `engine.ts` stays the one swap point for a future on-device model.
- Consequences: photos leave the phone (800 px, no location); Kindwise terms §17.5/§17.3.3 constrain the roadmap. Revisit before the trial ends (about 2027-01-02).

### D-08: Anonymous accounts for scanning (2026-11) — Accepted
- Decision: the first scan signs in an anonymous account (no UI); email sign-in keeps the anonymous session aside so used free scans stay counted.

### D-07: Gmail SMTP until a domain exists (2026-11-13) — Accepted, temporary
- Decision: sign-in codes go through the project Gmail. Supabase's "personal rather than transactional" warning accepted by the user.
- Consequences: must move to a domain sender before the store release.

### D-06: Production changes only through reviewed migrations (2026-10) — Accepted
- Decision: `db push --remote` of merged migrations only; never the dashboard or SQL editor. Owner-only RLS for every app table, enforced by pgTAP.

### D-05: Exact pin of supabase-js (2026-11) — Accepted
- Decision: `session.ts` relies on its internals, so upgrades are deliberate and tested (`supabase-version.test.ts`).

### D-04: One Supabase project for waitlist and app (2026-10-31) — Accepted
- Decision: project `rebloom` on the free plan; a keep-alive workflow pings it 3 times a day so it doesn't pause.

### D-03: Landing hero from local FLUX generation (2026-10-31) — Accepted
- Decision: ComfyUI + FLUX.1 schnell locally (no paid credits). Mobile framing fixed in CSS.

### D-02: Fonts Bricolage Grotesque + Figtree (2026-10-20) — Accepted
- Decision: the user compared alternatives and kept the originals. Don't re-propose.

### D-01: One repo, no workspace tooling (2026-10-20) — Accepted
- Decision: `app/`, `landing/`, `supabase/` in one git repo, each with its own `package.json`. No pnpm workspaces or Turborepo until real shared TS code exists.

---

## Iteration cycles

### I-03: Treatment plan (2026-12) — Risk: medium
- Spec / plan: `.planning/specs/treatment-plan.md`, `.planning/plans/treatment-plan.md`.
- Rounds: review rounds 1 and 2 fixed in PR #48.
- Outcome: merged (PR #48).

### I-02: Kindwise diagnosis rollout (2026-11 → 2026-12-05) — Risk: high
- Outcome: deployed 2026-12-03; first real scans failed on `similar_images=false`; fixed in PRs #38, #39, #40.
- Lesson: probe a real upstream once before trusting a fake (memories.md).

### I-01: Scan → Diagnosis (2026-10-25 → 2026-10-30) — Risk: high
- Rounds: 3 break-test rounds.
- Outcome: merged in PR #2.
- Lesson: four rules added to review.md §6 (normalize text, file owners, confidence ceiling, screen-reader progress).
