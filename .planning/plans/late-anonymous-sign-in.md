# Plan: Late anonymous sign-in overwrites a newer account

**Spec**: .planning/specs/late-anonymous-sign-in.md
**Epic**: none
**Created**: 2026-12-01
**Status**: draft, revision 2.1 (plan gate review: round 1 NEEDS CHANGES, all 8 taken; round 2 ACCEPT, 5 text fixes taken)
**Risk**: high
**Stack**: Expo app (TypeScript), `app/src/backend/` only. No server, no UI.

---

## What supabase-js 2.118.0 does

Read from `node_modules/@supabase/auth-js/dist/main/GoTrueClient.js`, not memory. `package.json` has `^2.118.0`; the lockfile pins 2.118.0.

- **No locks.** The client has `lock = null`, so no auth method serializes with another. `signInAnonymously` and `verifyOtp` can run at the same time.
- **Save, then event, then return.** Every sign-in saves (`_saveSession`), then emits an event, then resolves: `signInAnonymously` (~l.543), `verifyOtp` (~l.2069), `exchangeCodeForSession` (~l.1651), `setSession` with a valid token (~l.3073). So at write time nobody yet knows which call is writing.
- **`setSession` with an expired token** (the usual case for a stash) goes through `_callRefreshToken`. That saves, then emits **`TOKEN_REFRESHED`**, not `SIGNED_IN`. It also joins any refresh already in flight (`refreshingDeferred`). Its commit guard only fires when something was stored at the start, so it never protects a restore (nothing is stored then).
- **One key, with the user in it.** We pass no `userStorage`, so `_saveSession` writes the whole session, including `user.id`, to `rebloom-auth`. `rebloom-auth-user` is read, removed and rewritten only by `_recoverAndRefresh`'s migration path at start-up. That can't happen in this app; covered by the gate's start-up rule anyway.
- **No in-memory session.** `__loadSession` and the refresh ticker read storage every time. A session that never reaches storage is never refreshed or returned.
- **A failed refresh** that isn't retryable removes the stored session only if the stored access token has already expired (`_callRefreshToken` catch).

## Approach (revision 2): only `setSessionFromAuth` stores a new account

Gate review option Q6. Nothing is parked and there is no pending counter.

1. **Adapter gate** (`supabase.ts`). `setItem` on `rebloom-auth` / `rebloom-auth-user` asks a gate installed by `session.ts`. The existing `blockSessionWrites` check still runs first.
   - The gate **passes** a write only if its `user.id` is the account already on the phone: `currentUserId` when known, else the stored session's id (`signedInUserId()`, which covers start-up).
   - Everything else is **refused**: another account, an unreadable blob, or a guest (`null`). A gate that throws refuses and logs.
   - Result: supabase-js can refresh the current account but can never switch accounts (R1, R4, R6).
2. **`setSessionFromAuth` stores the winner itself.** When the newest sign-in answers OK (`generation === signInSequence`):
   1. Write `JSON.stringify(session)` to `rebloom-auth` directly. This is the same object supabase-js tried to save, on every path.
   2. Lift the sign-out block.
   3. Call `noteSignedIn`.
   - A write that throws returns `{ ok: false, error: 'unknown' }` and announces nothing (R10).
   - The block is no longer lifted when a sign-in starts, only when it commits. So a pending sign-in never opens a window for stale writes.
   - This works the same whether the caller passes the promise or awaits it first (`session.test.ts:29` awaits), which fixes review finding 1.
3. **Sign-out wins** (R9, Sanket 2026-12-01). `signOut()` bumps `signInSequence`, so every earlier sign-in is superseded.
4. **Superseded answers** return `unknown`, as today, and store nothing. There is one exception (R5, review finding 4): if the superseded session is anonymous and its user is the stashed user, its rotated tokens are written to `rebloom-anon-session`. The old refresh token is spent on the server, so keeping it would lose the anonymous account.
5. **`handleAuthChange`** ignores every event other than `SIGNED_OUT` whose user isn't `currentUserId` (review finding 2: `TOKEN_REFRESHED` too). Sign-ins are announced only by `setSessionFromAuth`.
   - While `currentUserId` is still unknown at start-up, it takes on a user only if that user matches `signedInUserId()` (review finding 7).
   - `TOKEN_REFRESHED` for the current user → `refreshed`, as today.

**Rejected** (round 1, with reasons kept):
- **Parking writes until the sign-in answers.** It breaks callers that await first (finding 1), and it needs a counter and an unclaimable key.
- **Aborting fetches.** We can't tie a fetch to a sign-in call.
- **A throwaway client per sign-in.** PKCE's code verifier lives in the main storage.

**Known limits:**
- **The same account signing in twice at once** (code resent, verified twice): the older sign-in's tokens may be kept, because both pass as "current account" writes. Both are valid sessions of the same user. Mark this with a `ponytail:` comment.
- **A superseded stash restore with a dead refresh token,** at a moment when the current account's stored access token has also expired: supabase-js's own failure path removes the stored session, and the user is signed out (`session_expired`). This needs a sign-in that is over an hour old at the moment of the race. Accepted; listed in the break-test report.
- **A sign-out supersedes a restore whose refresh then fails non-retryably.** Storage is empty, so supabase-js runs `_removeSession`. Its `SIGNED_OUT` is harmless (`currentUserId` is already null), but it also runs `removeAllPKCEVerifiers`, which would break a Google/Apple PKCE sign-in started after the sign-out. Not reachable today: only `verifyOtp` is wired. Revisit when OAuth ships.
- **A valid-token stash restore that an email sign-in overtook, answered with `session_not_found`** (the anonymous session was revoked on the server): supabase-js's `_getUser` calls `_removeSession` on any `AuthSessionMissingError`, whatever the expiry, so the email session is removed and the user hears `session_expired`. Pre-existing on develop. Needs a revoked anonymous session and an email sign-in during its restore. Pinned by an example test. Code review round 2, #2.
- **The anonymous account refreshes after an email sign-in commits, while the verify was in flight.** supabase-js's own commit guard discards that refresh, so the stash keeps tokens the server has already rotated. The next restore then fails and makes a new anonymous account. Needs the hourly refresh to land in that window; the before-commit case is fixed (the stash is taken at commit). Code review round 1, #2.
- **The app killed between our write and the announce** (same tick): the next start restores the stored session silently, with no `signed_in`, as for any restored session.

## Components

| Component | Type | Purpose |
|---|---|---|
| `sessionStorage` adapter | storage adapter (`supabase.ts`) | Asks the write gate for both session keys |
| `setSessionWriteGate` | setter (`supabase.ts`) | `session.ts` installs the gate without an upward import |
| `acceptsSessionWrite` | function (`session.ts`) | Pass only the account already on the phone |
| `setSessionFromAuth` | function (`session.ts`) | Stores and announces the newest winner; refreshes the stash from a superseded restore |
| `signOut` | function (`session.ts`) | Bumps `signInSequence` |
| `handleAuthChange` | listener (`session.ts`) | Ignores events for a user who isn't current; start-up adoption only for the stored user |

## New files

| File | Location | Purpose |
|---|---|---|
| `session-properties.test.ts` | `app/src/backend/__tests__/` | fast-check against a reference model |

## Files to change

| File | What changes | Why |
|---|---|---|
| `app/src/testing/fakeAuthServer.ts` | Per-request holds: `holdNext(endpoint, answer?)` returns a release function. Each held request is released on its own and answers with its own user (`/signup`, `/verify`, refresh, `GET /user`). The old `hold()` stays as a wrapper | Late answers in a chosen order (review finding 6) |
| `app/src/backend/supabase.ts` | `setSessionWriteGate(fn)`; `setItem` asks it for session keys; a gate that throws refuses; reset in `resetSupabaseForTests` | R1, R6 |
| `app/src/backend/session.ts` | Gate, commit write with try/catch, block lifted at commit, `signOut` bumps the sequence, stash refresh, `handleAuthChange` | R1–R10 |
| `app/src/backend/auth.ts` | Comment at l.37-38: a late verify signs in unless a sign-out or newer sign-in came first | R9 |
| `app/src/backend/__tests__/session.test.ts` | New `describe('late sign-ins (real client)')`; the l.52 test's comment and its sign-out expectation change to R9 | Spec criteria; R9 replaces the old rule |
| `app/src/backend/__tests__/supabase.test.ts` | Adapter gate: pass, refuse, a throwing gate refuses | R6 |

No screen, no `app.json`, no migration.

---

## Tasks

### Phase 1: Red tests (sequential)

| # | Task | Files | Test |
|---|---|---|---|
| 1 | `fakeAuthServer`: per-request holds with their own answers; the old `hold()` keeps working | `fakeAuthServer.ts` | Existing suites green |
| 2 | Red tests, all with the real supabase-js client: (a) hold `/signup` → `ensureScanSession()` gives `offline` → verify email → release: the email user is stored and current, one `signed_in`, no `switched_account`; (b) the anonymous answer released before the verify answers; (c) a stash restore with a **valid** token (hold `GET /user`) in both orders, the stash still stored; (d) a stash restore with an **expired** token (hold refresh), superseded: no `switched_account`, the stash holds the rotated tokens; (e) after (a), advance timers past the anonymous token's expiry: still the email user; (f) a late verify and a late anonymous sign-up after `signOut()`: nothing stored, no `signed_in` (R9). **Run them and record how each fails on today's code** | `session.test.ts` | Must be red |

### Phase 2: The fix (depends on Phase 1)

| # | Task | Files | Test |
|---|---|---|---|
| 3 | `setSessionWriteGate` and the adapter call; a gate that throws refuses and logs | `supabase.ts`, `supabase.test.ts` | Adapter tests |
| 4 | `acceptsSessionWrite` installed; `setSessionFromAuth` stores the winner (try/catch), lifts the block at commit; delete the now-wrong comment at `session.ts:228-229`; `signOut` bumps the sequence **only after `removeSessionKeys()` succeeds** (a failed sign-out supersedes nothing) | `session.ts` | 2(a)(b)(c)(f) green; `session.test.ts:360` (`setItem` throws) still `unknown` |
| 5 | Superseded anonymous restore refreshes the stash; `handleAuthChange` ignores other users' events, adopts at start-up only the stored user; `ponytail:` comment on the same-account limit | `session.ts` | 2(d)(e) green |
| 6 | Update the l.52 test and the `auth.ts` comment to R9 (and only those); run all of `session.test.ts`, `account-screens.test.tsx`, `kindwise-*.test.tsx` | `session.test.ts`, `auth.ts` | All green. Any other existing test that fails → stop and ask, don't edit it |

### Phase 3: Edge cases and properties (depends on Phase 2)

| # | Task | Files | Test |
|---|---|---|---|
| 7 | Edge tests: a refresh of the current account while a sign-in is held (saved, `refreshed`); two scans at once (one `/signup`); an unreadable blob written by supabase-js (refused, no throw); writing the winner fails (`unknown`, no event); restart after each Task 2 case (new client, same localStorage → the expected user, `-user` matching or absent); the known limit pinned as an example (a superseded expired-stash restore whose refresh fails non-retryably while the stored access token has expired → `session_expired`), so a change in it shows up | `session.test.ts` | Spec edges 4, 6, 7, 8; R10 |
| 8 | Property test against a reference model. Commands: scan (anonymous sign-up or stash restore, whichever the code picks), email start (user A or B), sign-out, release any held request (OK, or fail with its own answering user), refresh tick. **A start counts when its request reaches the fake server**: after each start command the test settles until that held request is visible, because `ensureScanSession` bumps the sequence only after `getCurrentUser()`. Refresh releases are OK or retryable failures only: the non-retryable failure with an expired access token is a known limit, kept out of the generator and covered by its own example test in task 7. Model: a sign-in commits only if it answers OK while it is still the newest start since the last sign-out. A sign-out sets the expected user to none and supersedes everything open. A failure leaves the expected user alone. A refresh never changes the user. Check after every command: the stored user = the model's user; the last of the `signed_in`/`signed_out` events matches it; never two users announced without a `signed_out` between them. 200 runs | `session-properties.test.ts` | Edge 10, all orders |

### Phase 4: Done check

| # | Task | Files | Test |
|---|---|---|---|
| 9 | `npx tsc --noEmit`, `npx expo lint`, full `npx jest`; then the break-test report (global CLAUDE.md §3a.3), report only | none | All green |

### Parallel vs sequential

| Parallel group | Tasks | Why |
|---|---|---|
| A | 3 alongside the start of 4 | Different files; 4 only needs 3's setter signature |
| B | 7, 8 | Different files, both test the finished code |

| Sequential | Depends on | Why |
|---|---|---|
| 2 | 1 | Needs per-request holds |
| 3–6 | 2 | TDD: red first |
| 5 | 4 | Same file, builds on the commit path |
| 7, 8 | 6 | Test the finished change |
| 9 | 7, 8 | Final check |

One commit per task. Branch `fix/late-anonymous-sign-in` from `develop`. PR into `develop`.

---

## Testing plan, traced to the spec

| Spec item | Test (task) |
|---|---|
| R1, edge 2 (the reported bug) | 2a |
| R1, R2, edge 1 | 2b |
| R3, R5, edge 3 | 2c, 2d |
| R2, edge 9 | 2d, 2e |
| R4, edge 4 | 7 |
| R9, edge 5 | 2f, 6 |
| R7, edge 6 | 7 + existing "share one attempt" test |
| edge 7 | 7 (restarts) |
| R6, edge 8 | 3, 7 |
| R10 | 4, 7 |
| edge 10, all orders | 8 |
| R7 unchanged behaviour | existing `session.test.ts`, `account-screens.test.tsx`, `kindwise-*.test.tsx` |

Data layer: N/A (no DB). Business logic: tasks 3–8. Integration: the real supabase-js client against `fakeAuthServer` (2, 7, 8). UI: unchanged; the screen suites are the regression check.

## Risks

- **A supabase-js upgrade changes the save order, the stored format or adds a memory cache.** Task 2's real-client tests and the restart tests fail if it does. Keep them unmocked.
- **Our stored format must stay readable by supabase-js.** It is `JSON.stringify` of the returned session, the same thing `_saveSession` stores without `userStorage`. The restart tests (7) prove supabase-js reads it back and refreshes it.
- **R9 changes the shipped behaviour.** A late verify after a sign-out no longer signs in. The only places that assert the old rule are `session.test.ts:52` and the `auth.ts` comment (task 6).

## Gate 2

**Architecture**
- [x] Follows existing patterns (session logic in `session.ts`; `supabase.ts` keeps only the adapter; setter pattern as for `blockSessionWrites`)
- [x] Each layer only calls the layer below (screens → `session.ts` → `supabase.ts`; the gate is installed downward through a setter)
- [x] Components in the right directories

**Task breakdown**
- [x] All files to change are listed
- [x] New files listed with locations
- [x] Each task is small (≤ 3 files, one commit)
- [x] Dependencies clear
- [x] Parallel vs sequential marked

**Testing**
- [x] Data layer tests: N/A, no DB
- [x] Business logic tests planned (3–8)
- [x] Integration tests planned (real client + fake server)
- [x] UI tests: none changed; screen suites as regression
- [x] Every spec edge case maps to a test

**Result: PASSED**

---

## Build notes (deviations found while building)

- **A stash restore that fails after an email sign-in** fell back to a new anonymous sign-up. Being the newest sign-in, it replaced the email account. `ensureScanSession` now checks again before signing up. Test: "a stash restore that fails after an email sign-in".
- **Code review round 1, #1: a scan nobody tapped overtook the user's own sign-in.** `finishPendingScans` runs on every focus of the My Plants tab and goes through `ensureScanSession`. A scan that started an anonymous sign-up or stash restore while an email verify was still answering became the newest sign-in, and the user's code was spent for nothing.
  - **Fix:** `setSessionFromAuth` tracks the sign-ins the user started. Scans (`commitSignIn` directly) wait for those to finish, at most `SESSION_TIMEOUT_MS`, then answer `offline`.
  - **Property test:** checks that no scan sign-in starts while an email sign-in is answering. Starts half its runs with a stashed anonymous account and asserts that restores, overlapping email sign-ins and waiting scans are all reached.
  - This corrects the plan-review note that scans only start from the camera.
- **Code review round 1, #2: the stash is taken when the sign-in commits,** not when it begins.
- **Code review round 2, #1: a user sign-in stops holding scans back after `SESSION_TIMEOUT_MS`.** That is when the user is told "offline". Without this limit, a request that never came back blocked scanning until the app restarted.


## Swarm fixes (2026-12-02)

- Start-up with an expired token and no network: supabase-js reports `INITIAL_SESSION` with no session while one is stored. The stored account stays the current one, or the write gate refuses every later refresh.
- `joinSignIn`: the same code entered again, or a scan retry, waits for the sign-in already in flight (until anything newer starts, at most 60 s).

Still open, accepted for now:

- A code check that answers after the user was told "offline" is dropped if a scan has started a sign-in since, even when that sign-in then fails. The code is spent; a new one is needed.
- A guest with an expired token who starts offline and is later refused sees "Sign in again to keep your account" (develop does the same after an online start).
- Code A being checked, then a wrong code B, then A again: A is dropped (newest start wins, even when it fails).
- (Also on develop) A scan after sign-out can pick up the old account's refresh that is still in flight; if it is refused, the anonymous stash is dropped.
- (Also on develop) A stash with a malformed access token is never dropped, so signed-out scans keep failing. Needs a damaged or tampered stash.
