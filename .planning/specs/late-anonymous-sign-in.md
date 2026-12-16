# Spec: Late anonymous sign-in overwrites a newer account

**Created**: 2026-12-01
**Status**: draft (revised after plan gate review, 2026-12-01)
**Risk**: high
**Author**: Sanket
**Epic**: none

**Sources**: CodeRabbit comment on PR #32 (`ensureScanSession`), deferred in `.handoff/kindwise-diagnosis.md` ("PR #32 bot review: decisions") · risks in `.planning/plans/accounts.md` · `app/src/backend/session.ts`, `app/src/backend/supabase.ts`

**Risk reasoning**: Supabase auth. A failure signs the user out of their account without asking, and their next scans go to another account. That's "user locked out" on the review.md scale. Nothing on the phone is lost.

**Seen on a device**: no. Reported by CodeRabbit and confirmed by reading the code (trace below). Not yet reproduced in a test.

---

## Problem

`ensureScanSession()` stops waiting for `signInAnonymously()` after `SESSION_TIMEOUT_MS` (10 s), but the supabase-js call keeps running. If the user signs in with email in the meantime and the anonymous call answers afterwards, supabase-js saves the anonymous session over the email one and sends `SIGNED_IN`. `handleAuthChange` takes that as a new user and announces `signed_out: switched_account`, then `signed_in` (anonymous). The generation check in `setSessionFromAuth` (`session.ts:248`) only runs after supabase-js has already saved, so it can't stop it. The same applies to the stash restore (`setSession(stash)` makes a network call) and to any sign-in that a newer one overtakes.

Trace:
1. A scan calls `ensureScanSession` → `signInAnonymously()`. The network is slow; after 10 s the scan shows "offline". The call is still running.
2. The user signs in with an email code → `setSessionFromAuth(verifyOtp)` bumps `signInSequence`, stores the email session and announces `signed_in`.
3. The anonymous call answers → supabase-js `_saveSession` → `sessionStorage.setItem('rebloom-auth', anon)` → `SIGNED_IN` → `noteSignedIn(anon)` → `switched_account`.

The user now looks like a guest, Settings shows them signed out, and their next scans count against an invisible anonymous account.

## Goal

A sign-in that a newer sign-in has overtaken can never save its session on the phone or be announced to listeners, whichever order the two answer in. Proven by tests that drive the real supabase-js client against `fakeAuthServer` with the late endpoint held. `typecheck`, `lint` and `test` pass.

## User Stories

- As a **guest who scanned on a slow connection and then signed in with email**, I want to stay signed in as that email account, so a scan the app already gave up on can't sign me out or move my scans to an invisible account.
- As a **user who signed out, then scanned (which restores the stashed anonymous session) and then signed in again**, I want the late restore not to replace my new sign-in.

## Requirements

### Must-have

1. **Commit gate.** The session is saved only for the newest sign-in. A session write from a sign-in that a newer one (or a sign-out) has overtaken is refused where supabase-js saves it (the `sessionStorage` adapter in `supabase.ts`), not only after the call returns. This covers both `rebloom-auth` and `rebloom-auth-user`.
2. **No announcement.** Listeners never hear `signed_in`, `refreshed` or `signed_out: switched_account` caused by a superseded sign-in. That includes the `SIGNED_IN` and later `TOKEN_REFRESHED` events that supabase-js sends for it.
3. **It applies to every sign-in path that goes through `setSessionFromAuth`**: `signInAnonymously`, `setSession(stash)`, `verifyOtp`, `exchangeCodeForSession`. The gate isn't specific to anonymous sign-in.
4. **Refreshes of the current account still save**, including one that lands while a sign-in is pending and before it answers.
5. **The stash survives a superseded restore.** `rebloom-anon-session` is dropped only when its restore actually wins. A lost restore leaves it in place for the next sign-out, holding the **newest tokens**: a restore with an expired token rotates the refresh token on the server, so the stash must take the rotated tokens from the lost restore's answer (gate review finding 4).
6. **Fail safe.** If the gate can't read the blob being saved (bad JSON, no `user.id`), it refuses the write. The gate never throws into supabase-js.
7. **Existing behaviour is kept**: two scans at once still share one attempt (`ensuring`), unless a newer sign-in (even a wrong code) or a sign-out has overtaken it, in which case the next scan starts its own; after `signOut()` the phone stays signed out (`blockedUntilSignIn`); a sign-in that answers after our timeout, with no sign-out or newer sign-in in between, still signs in (`auth.ts:37`); the existing `session.test.ts` and `account-screens.test.tsx` tests still pass unchanged, except the ones that assert rule 9's old behaviour.
8. **One code path.** The gate lives in `session.ts` and `supabase.ts`; no screen or caller changes.
9. **Sign-out wins** (decided by Sanket 2026-12-01, gate review finding 3). `signOut()` supersedes every sign-in that started before it: a late answer after a sign-out is neither stored nor announced. Replaces the earlier "late verify after a sign-out still signs in" (`session.ts:219`, `session.test.ts:52`).
10. **Never announced without being stored.** Listeners hear `signed_in` only after the session is on the phone. If writing it fails, the sign-in returns `unknown` and nothing is announced.

### Nice-to-have

- A dev-only `console.warn` when a superseded write is refused, so it shows up in a device log.

### Out of scope

- Making sign-in compulsory (already declined: it breaks "works without signing up").
- The pending-scan owner gap in `saveScan.ts` / `diagnose.ts` (under a second; worst case is a removable row; PR #32 says it was skipped).
- Cancelling the request at the server. A late anonymous account may still be created in `auth.users` (see Open Questions).
- Any UI change. The superseded session is dropped silently.

## Data Model

None. No migration in `rebloom.db` or Supabase. Local storage keys are unchanged: `rebloom-auth`, `rebloom-auth-user`, `rebloom-auth-code-verifier`, `rebloom-anon-session`.

## API Changes

None. No Edge Function or `supabase/config.toml` change. The app's internal `session.ts` exports keep their signatures (`setSessionFromAuth`, `ensureScanSession`, `signOut`, `getSession`, `onSessionChange`).

## UI Changes

None.

## Edge Cases

1. **Late anonymous sign-in, before the email answers.** Anonymous answers between the email verify starting and finishing. Email wins; listeners never hear `signed_in` for the anonymous user.
2. **Late anonymous sign-in, after the email answers** (the reported bug). The email session stays stored; no `switched_account`.
3. **Late stash restore**, in both orders as in 1 and 2. The email session wins and the stash is kept.
4. **Refresh of the current account** while a sign-in is pending, and after the superseded one answers: it saves and emits `refreshed` as today.
5. **Late sign-in after a sign-out** (anonymous or email) with no newer sign-in: the phone stays signed out, nothing stored, no event (R9).
6. **Two scans at once**: one anonymous account, as today.
7. **App killed while the late call is in flight**: on restart, `rebloom-auth` holds whichever session won, whole, never the superseded one and never a mix of the two (`rebloom-auth` and `-user` from different users).
8. **Unreadable blob** while a sign-in is pending: the write is refused and the sign-in returns an error code; nothing throws out of the storage adapter.
9. **Superseded session's later events** (`TOKEN_REFRESHED` from its auto-refresh timer, the `-user` key write) are ignored and never saved.
10. **Two email sign-ins overlap** (user resends the code and verifies twice): the newer wins, as in the existing "newer sign-in supersedes" test, now also at the storage layer.

## Testing Criteria

All in `app/src/backend/__tests__/session.test.ts` unless noted. The new tests use the **real supabase-js client against `fakeAuthServer`**: the existing supersede test passes a hand-made promise, so supabase-js never writes and the bug can't show there. `fakeAuthServer.hold()` gains `'signup'` (anonymous) so a test can hold the anonymous answer.

**Happy path**
- Guest scans, the anonymous sign-in answers in time: anonymous session stored and returned, as today.
- Email sign-in with no anonymous call in flight: unchanged.
- Sign out, scan: the stash is restored, as today.

**The bug (red first)**
- Hold `signup`; `ensureScanSession()` times out (`offline`); verify an email code; release `signup`. Then `signedInUserId()` is the email user, `getCurrentUser()` returns the email user, and the events hold one `signed_in` (email) and no `switched_account`. This test must fail on today's code.
- The same with the release before the verify answers (hold `verify` too).
- The same for the stash restore (hold `refresh`/`user` as `setSession` needs), plus `rebloom-anon-session` is still stored.
- After the release, advance timers past the anonymous token's refresh: still the email user, nothing saved.

**Edge cases**
- A refresh of the current account while a sign-in is held: saved, `refreshed` emitted.
- A late anonymous sign-in and a late email verify after `signOut()` with nothing newer: nothing stored, no event (R9).
- The stash restore with an **expired** token (hold `refresh`), superseded: no `switched_account`, and `rebloom-anon-session` holds the rotated tokens.
- Writing the winning session fails (`setItem` throws): `{ ok: false, error: 'unknown' }`, nothing announced (R10).
- An unreadable blob written while a sign-in is pending: refused, no throw.
- Restart simulation (new client over the same localStorage) after each bug test: the stored session is the email user's, and `-user` matches it.
- **Property test** (fast-check, new `app/src/backend/__tests__/session-properties.test.ts`): random interleavings of scans, email sign-ins, sign-outs, answers and refreshes, checked after every step against a small reference model (the newest start since the last sign-out commits only if it answers OK; a sign-out clears the user). The stored user always equals the model's user, and the last `signed_in`/`signed_out` event matches it. Exact model and generator limits: plan task 8.
- Every existing test in `session.test.ts`, `account-screens.test.tsx` and `kindwise-*.test.tsx` passes unchanged.

## Dependencies

- `@supabase/supabase-js` as pinned in `app/package.json`. The gate relies on supabase-js saving through the `storage` adapter we pass, under `storageKey`. Check this for the pinned version during planning, not from memory.
- `app/src/testing/fakeAuthServer.ts` (add a `'signup'` hold).
- `fast-check` (already a dev dependency).
- No server, no Docker needed for these tests.

## Open Questions

- **Orphan anonymous users.** A superseded anonymous sign-in still creates a row in `auth.users` that nothing uses. Supabase does not delete anonymous users on its own. Fine at this scale. If the count grows, add a scheduled cleanup (e.g. anonymous users older than 30 days with no scans) as its own spec.

---

## Gate 1

**Completeness**
- [x] Problem is clearly stated (with the code trace)
- [x] Goal is specific and measurable (never saved or announced; real-client tests with held endpoints)
- [x] At least one user story (2)
- [x] Requirements split into must-have, nice-to-have, out of scope
- [x] Out of scope section exists

**Data Model**: N/A, no tables or migrations. Local keys listed, unchanged.

**API**: N/A, no endpoints. Internal exports keep their signatures.

**Quality**
- [x] Edge cases listed (10)
- [x] Testing criteria for happy path
- [x] Testing criteria for edge cases (plus a property test)
- [x] Dependencies listed
- [x] Risk rated in the header

**Result: PASSED**
