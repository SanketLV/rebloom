# Rebloom app

Expo SDK 58 · Expo Router · TypeScript (strict). Android and iOS only: the local SQLite database needs extra setup on web, so `npm run web` isn't supported.

## Run

```bash
npm install
npx expo start     # scan the QR code with Expo Go, or press a / i
```

Everything the scan flow uses (camera, image picker, image manipulator, SQLite, file system) ships in Expo Go 58, so no dev build is needed yet.

## Check

```bash
npm run typecheck
npm run lint
npm test
npx expo-doctor
```

## Where things live

| Path | What |
|---|---|
| `src/app/` | Routes. `(tabs)/` holds Today and My Plants; `scan/` is a full-screen modal with its own stack (camera → analyzing → questions → result); `settings` is pushed from the profile icon. |
| `src/diagnosis/` | The `Diagnoser` interface, the condition catalogue, the follow-up questions and the answer re-ranking rules. `engine.ts` is the one place to swap in the on-device model. |
| `src/scan/` | The scan session (one scan's photo, diagnosis and answers; deletes its temp files), the diagnosis runner and the save services. |
| `src/storage/` | SQLite schema (`migrations.ts`) and repositories. Every value is a bound parameter. |
| `src/backend/` | Supabase: config from env, the lazy client, the session module, sign-in and delete (`auth.ts`), error codes. Only the account feature imports it (a test enforces it); see Backend below. |
| `src/account/` | Accounts: the Settings card, the sign-in and account views, the account state store, input cleaning and the plain-words messages. Routes in `src/app/account/`. |
| `src/photos/` | Resizing, the temp folder (`cache/scans/`) and permanent photos (`document/photos/`). |
| `src/components/TabBar.tsx` | Custom tab bar with the raised Scan button |
| `src/theme/tokens.ts` | Colors, radius, spacing, type styles. **The only file allowed to contain hex colors** (a test enforces this). |
| `src/theme/fonts.ts` | Bricolage Grotesque (headings) and Figtree (body). One family name per weight, because Android ignores `fontWeight` on custom fonts. |
| `src/testing/` | Test-only fakes for the native modules (see below). Never imported by app code. |

Design source: the "Rebloom App Screens" canvas. Each placeholder screen names the artboard it becomes.

## Diagnosis

`src/diagnosis/engine.ts` is the one swap point. With the backend configured, scans go to **Kindwise** (plant.id, species + health) through the `diagnose` Edge Function (`.planning/specs/kindwise-diagnosis.md`):

- **The Kindwise key is never in the app.** Only the function holds `KINDWISE_API_KEY`; a test (`guards.test.ts`) fails if `app/src` mentions Kindwise's key or address.
- **Who scans:** the first scan signs in an anonymous account (no email, no UI; Settings still shows a guest). Signing in with email keeps the anonymous session aside (`rebloom-anon-session`) and the next scan after a sign-out goes back to it, so its used free scans stay counted.
- **3 free scans a month** per account, counted on the server. Failed and not-a-plant scans aren't counted.
- **The photo leaves the phone** (800 px, no location). The scan row and a stored copy of the photo are written *before* it's sent (`status = pending`), so a scan cut off by a closed or killed app finishes from My Plants (`scan/resumePending.ts`, only when My Plants opens: an app start still sends nothing). With the result stored (`ready`), the app tells the server to delete Kindwise's copy. Closing a result without saving removes the scan, as before.
- **Kindwise names** for our 7 conditions are in `src/diagnosis/kindwiseMap.ts`. Kindwise publishes no class list: confirm them against real answers (device checklist). Unknown names keep Kindwise's name and aren't re-ranked by our questions.
- **Locally**: copy `../supabase/functions/.env.example` to `../supabase/functions/.env` and run `npx -y supabase@3 functions serve`. It points the function at the fake plant.id the local tests start, so nothing reaches Kindwise or spends credits. A real key goes only in that `.env`, never in the repo.

## The fake diagnoser

Without a backend, `fakeDiagnoser` gives realistic, repeatable results (the same photo always gets the same answer; about 1 in 4 comes out low-confidence). Anything it produces carries a **Demo** tag on Analyzing, Questions, Result and My Plants, so a demo result is never mistaken for a real one.

## Tests and native modules

Native modules don't run in jest, so `jest.setup.ts` swaps in the fakes from `src/testing/`:

- **SQLite**: a real SQLite engine (sql.js, WebAssembly) behind the same methods the app uses, so migrations and queries run for real. It has one connection, so "database is locked" can only show up on a device.
- **File system**: an in-memory `File` / `Directory` / `Paths` that can fail on demand (`fakeFs.failNext('copy')`).
- **Camera, image picker, image manipulator, crypto**: controllable through `mockCamera`, `mockPicker`, `mockManipulator`, `mockSqlite` in `src/testing/nativeMocks.ts`.
- **Supabase session storage**: `expo-sqlite/localStorage/install` is replaced by an in-memory `localStorage` (`src/testing/fakeLocalStorage.ts`), cleared before each test.
- **Supabase Auth**: the session tests run the real `supabase-js` against `src/testing/fakeAuthServer.ts`, a `fetch` stand-in for the verify, refresh, logout, anonymous sign-up and user endpoints that can fail on demand (`server.next.refresh = 'offline'`).
- **The diagnose function**: `src/testing/fakeDiagnoseServer.ts` answers `/functions/v1/diagnose` on top of the auth fake (`server.answers = [{ status: 429, resetsAt }]`). `kindwise-flow.test.tsx` runs the whole Kindwise path on it.

## Backend

The app talks to Supabase through `src/backend/` only. Server-side rules, migrations and tests live in `../supabase/` (see `supabase/README.md`).

- **Config**: copy `.env.example` to `.env.local` and fill in `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Without them the backend counts as not configured and every call returns `not_configured`; the app works as before. Release builds need an `https://` URL.
- **Local stack**: from the repo root, `npx -y supabase@3 start`, then `npx -y supabase@3 status` for the values. On the iOS simulator use `http://127.0.0.1:54321`; on the Android emulator `http://10.0.2.2:54321` (its `127.0.0.1` is the emulator itself), or `adb reverse tcp:54321 tcp:54321` first. On a phone running Expo Go use this computer's LAN address (`http://192.168.x.x:54321`): `localhost` on the phone is the phone.
- **Session** (`src/backend/session.ts`): the only module that reads or changes the session. It is stored in `expo-sqlite` localStorage, refreshed only while the app is in the foreground, and `getSession()` answers within 10 s even offline. Signing out never touches plants, scans or photos.
- **Upgrading `@supabase/supabase-js`**: it is pinned to an exact version, because `session.ts` depends on how it saves sessions. Before changing the version, re-read `_saveSession`, `_callRefreshToken` and `_getUser` in `@supabase/auth-js` `GoTrueClient`, then update `src/backend/__tests__/supabase-version.test.ts`.
- **Who reaches `src/backend/`**: only the files listed in `ALLOWED_BACKEND_IMPORTERS` (`src/__tests__/guards.test.ts`): the account feature, Settings, and the scan files that send a photo or finish a pending scan. Opening the app and its tabs sends nothing (`root-layout.test.tsx`); the Settings account card reads the session when Settings opens.
- **Accounts** (`.planning/specs/accounts.md`): sign-in by a 6-digit email code from Settings → account card. `/account` shows the sign-in screen when signed out and the account (sign out, delete) when signed in; the email and code steps are dismissed back to it after a sign-in. On the local stack every code lands in Mailpit (`http://127.0.0.1:54324`); the delete needs `npx -y supabase@3 functions serve`.
- **Device checks** for this part are in `../.handoff/device-checklist.md`.

## Notes

- Light mode only (`userInterfaceStyle: "light"`) until dark mode is designed.
- Testing Library v14: `render` and `fireEvent` are async, so always `await` them.
- Keep test files out of `src/app/`; anything in there can become a route.
- Text lengths (plant name, room) count code points, not UTF-16 units: don't use `TextInput maxLength`, which can cut an emoji in half.
- Formatting: `npx prettier --single-quote --print-width 100 --bracket-same-line`.
