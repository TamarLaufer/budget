# Spendo — shared household budget

A Hebrew (RTL), Android-first budgeting app for a shared household. Two or more people sign in with
their own accounts, join the same household, and see the same transactions, categories, monthly
budgets and totals. Every transaction records who created it.

| Part | Stack |
| --- | --- |
| Mobile app (repo root) | Expo SDK 57, React Native 0.86, TypeScript (strict), Expo Router, Redux Toolkit, Reanimated, styled-components |
| Backend (`server/`) | Express 5 API on Cloud Functions for Firebase (2nd gen, `me-west1`), Node.js 22, TypeScript (strict), Zod, Helmet, express-rate-limit, pino |
| Database | Cloud Firestore, read and written only by the API (Admin SDK); security rules deny all client access |
| Identity | Firebase Authentication (email/password) |
| Shared contract | `shared/api.ts` (DTO types) and `shared/limits.ts`, used by both packages |

## Architecture

```text
┌──────────── Android app ────────────┐        HTTPS + Bearer <Firebase ID token>        ┌────────── API (server/) ──────────┐
│ Firebase JS SDK (sign-in, token)    │ ───────────────────────────────────────────────▶ │ authenticate → requireHousehold → │
│ api/client.ts (token injection,     │                                                   │ requireRole → controller →        │
│   401 refresh+retry, timeouts)      │ ◀─────────────── JSON / {error:{code,message}} ── │ service → repository (Firestore)  │
│ Redux slices = working copies       │                                                   └───────────────┬───────────────────┘
│ selectors = all derived money math  │                                                                   │
└─────────────────────────────────────┘                                                      Cloud Firestore (source of truth)
```

- **Firestore is the source of truth.** Redux holds working copies. Mutations apply the server's
  response (POST → add returned record, PATCH → replace, DELETE → remove); no refetch after each write.
- **Derived values are never stored.** Spending per category, remaining, percent used, fill and
  over-budget state are computed by pure functions (`src/budget/calculations.ts`) through memoized
  selectors (`src/store/selectors.ts`) from the month's real transactions and budgets.
- **Money is integer agorot everywhere** (₪87.90 = `8790`): stored as Firestore integers,
  `z.number().int()` on the API, and text-based parsing of user input
  (`parseShekelInput`) so no floating-point arithmetic ever touches an amount.
- **Months are calendar months.** Transaction dates are stored as `YYYY-MM-DD` strings; a budget is
  unique per household + category + year + month, so changing October never touches September.
- **Animations are UI state only** (Reanimated shared values in `ProgressBar`/`CategoryCard`);
  they read values from Redux selectors and never feed back into financial state.

### Backend layout (`server/src`)

| Folder | Responsibility |
| --- | --- |
| `routes/` | Route table and middleware wiring (HTTP concerns only) |
| `controllers/` | Parse/validate the request with Zod, call a service, map the response |
| `services/` | Business rules and permission checks |
| `db/` | Firestore client, document layout (`models.ts`), UUID ids |
| `repositories/` | All Firestore access; household data lives under `households/{id}/…` and every call takes `householdId` explicitly |
| `middleware/` | `authenticate`, `requireHousehold`/`requireRole`, rate limits, central error handler |
| `validators/` | Strict Zod schemas (unknown keys are rejected) |
| `config/` | Env parsing, Firebase Admin verifier, logger |
| `utils/` | Errors, date helpers, DTO serializers |

### Frontend layout (`src`)

| Folder | Responsibility |
| --- | --- |
| `app/` | Expo Router routes only (thin files); `_layout.tsx` holds the session-based route guards |
| `screens/` | Screen components |
| `components/` | Reusable UI (existing `BudgetSummary`, `CategoryCard`, `ProgressBar`, `Header` + `ui/` kit) |
| `store/` | Redux Toolkit slices, thunks and selectors |
| `api/` | HTTP client, typed endpoints, error-code → Hebrew message mapping |
| `auth/` | Firebase initialization (AsyncStorage persistence) and session wiring |
| `budget/` | Pure domain logic: money, periods, calculations, form validation, filters |
| `practice/` | Reanimated practice components (reachable from Settings in dev builds only) |

## Security model

1. **Authentication** — every `/api/*` request must carry `Authorization: Bearer <Firebase ID token>`.
   `server/src/middleware/authenticate.ts` verifies it on *every* request with Firebase Admin
   (signature, issuer, audience, expiry, and revocation when `FIREBASE_CHECK_REVOKED=true`), then maps
   the Firebase uid to the Spendo user (created on first sign-in; its id is derived from the uid). The app's token comes from the
   Firebase SDK, which refreshes it automatically; after a 401 the client force-refreshes once and retries.
2. **Household authorization** — `requireHousehold` loads the caller's membership from the database.
   The household is **never** taken from the request: all request schemas are strict, so a
   `householdId`/`userId` in a body or query string is rejected with 400, and every repository
   query is scoped by the membership's `householdId`. Another household's record ids return 404.
3. **Roles** — OWNER / ADMIN / MEMBER:

   | Action | OWNER | ADMIN | MEMBER |
   | --- | :-: | :-: | :-: |
   | View household data, add transactions | ✓ | ✓ | ✓ |
   | Edit/delete own transactions | ✓ | ✓ | ✓ |
   | Edit/delete others' transactions | ✓ | ✓ | |
   | Manage categories, budgets, payment methods, household name | ✓ | ✓ | |
   | Invite MEMBER / revoke invitations | ✓ | ✓ | |
   | Invite ADMIN, change roles, remove members | ✓ | | |
   | Leave the household | | ✓ | ✓ |

4. **Invitations require a verified email.** Firebase lets anyone register an unverified account for
   any address, so accepting/declining/listing invitations requires `email_verified` in the token.
   The app sends a verification email on registration.
5. **Integrity under concurrency** — Firestore transactions with keyed documents: membership lives
   on the user's document (one household per user), one pending invitation per email per household,
   one budget per category and month, one transaction per import id, unique names through claim
   documents. Firestore serializes conflicting transactions, so races cannot create duplicates.
6. **Hardening** — Helmet headers, CORS closed by default (native apps need none), per-IP API rate
   limit plus a per-user invitation limit, 100 kB JSON body limit, consistent error format, no stack
   traces or internal messages in responses (logged server-side with the Authorization header redacted).
7. **Secrets** — `.env`, service-account JSON and keystores are git-ignored. The app only contains the
   public Firebase web config (`EXPO_PUBLIC_*`); Firebase Admin credentials exist only on the server.

### Decisions worth knowing

- **Expo Router** (built on React Navigation) is used for navigation, as required by `AGENTS.md`.
- **One household per user** (MVP): membership is stored on the user's document.
- **Categories and payment methods are deactivated, not deleted**, so history keeps its references.
  Inactive categories still appear on a month's dashboard if that month has a budget or spending.
- **Invitation delivery**: the API creates the invitation; the invitee sees it after signing in with
  that (verified) email. No email is sent by the backend in this MVP — tell your partner to sign up.
- **Offline**: no offline sync. Requests fail with a clear message, and the add/edit form keeps every
  value after a failed save so nothing typed is lost.
- **Budget alerts** (Settings → התראות תקציב, off by default): when an expense dated in the current
  month (Israel time) brings a category to 80% or 100% of that month's budget, every household
  member who opted in gets a push notification. Each threshold is sent at most once per household,
  category and month (a keyed `budgetAlerts` document; safe under concurrent saves). There is
  no re-arming within a month: if an edit or delete lowers usage, that threshold does not fire again.
  Jumping past 100% sends only the 100% alert. Budget edits never alert. Recipients are resolved
  from current membership at send time, so former members get nothing. Alert work runs after the
  save and never fails it. On Cloud Functions the response waits for it (up to 15 s), because work left
  running after a response may never finish there.

## Push notifications (budget alerts) — one-time setup

Push needs a development build or APK (not Expo Go) and FCM credentials. Nothing secret is committed.

1. **Firebase console** → the existing project → add Android apps `com.tamarlaufer.spendo` and
   `com.tamarlaufer.spendo.dev`, then download `google-services.json` (it contains both) into the
   repository root. It is gitignored.
2. **EAS file variable** (for cloud builds), per environment you build:
   `npx eas-cli@latest env:set --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --environment preview --environment development --visibility secret`
   For local builds add `GOOGLE_SERVICES_JSON=./google-services.json` to `.env`.
3. **FCM V1 key**: Firebase console → Project settings → Service accounts → generate a private key,
   then `npx eas-cli@latest credentials` → Android → *Google Service Account* → *FCM V1* → upload it.
   Keep the JSON outside the repository.
4. **Server** (optional): enable *Enhanced push security* in the EAS dashboard and give the function
   `EXPO_ACCESS_TOKEN` as a secret.
5. Build a new APK: the `expo-notifications` plugin and `google-services.json` are build-time.

## Local development

### Prerequisites

- Node.js 24 LTS (22.18+ works) and npm
- Firebase CLI 15+ (`npm install -g firebase-tools`) and **Java 21+** for the emulators. If your default
  Java is older (Android builds use 17), point `JAVA_HOME` at a newer one in the emulator terminal
  only, e.g. Android Studio's bundled runtime `C:\Program Files\Android\Android Studio\jbr`.
- A Firebase project with **Email/Password** sign-in enabled
- For Android: JDK 17, Android SDK (`ANDROID_HOME`), a device with USB debugging or an emulator

### 1. Install

```bash
npm ci                    # app
npm --prefix server ci    # API
```

### 2. Configure

```bash
cp .env.example .env      # app: API URL + Firebase web config
```

- App `.env`: Firebase console → Project settings → *Your apps* → Web app → config values.
  `EXPO_PUBLIC_API_URL` is `http://10.0.2.2:3000` for the emulator, or `http://localhost:3000` on a
  phone with `adb reverse tcp:3000 tcp:3000`.
- `server/.env`: `FIREBASE_PROJECT_ID` (the project the app signs in to) and
  `FIRESTORE_EMULATOR_HOST=127.0.0.1:8085`. For revocation checks (`FIREBASE_CHECK_REVOKED=true`, the
  default) also set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account JSON stored **outside the repo**.

### 3. Run

```bash
npm --prefix server run dev:firestore   # terminal 1: Firestore emulator on :8085 (data kept in server/.firestore-dev)
npm --prefix server run dev             # terminal 2: API on http://localhost:3000 (GET /health)
npx expo run:android                    # first time, or after adding native modules (development build)
npx expo start --dev-client             # daily: JS reloads without rebuilding
```

Outside production the local API refuses to start without `FIRESTORE_EMULATOR_HOST`, so it can never
write to a real Firestore. Sign-in still uses the real Firebase Authentication project.

To run the deployable function itself: `npm --prefix server run emulators` (Auth, Firestore and
Functions emulators on the `demo-spendo` project; the API is at
`http://127.0.0.1:5001/demo-spendo/me-west1/api`).

The app uses native modules (Reanimated, date picker, AsyncStorage), so it needs a development
build; Expo Go is not supported.

## Verification

| Command | What it runs |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` for app and server |
| `npm run lint` | ESLint for app and server, zero warnings allowed |
| `npm run test:frontend` | Jest: calculations, money parsing, periods, form validation, filters, reducers, selectors, API client, `TransactionForm` |
| `npm run test:backend` | Vitest unit + integration (starts a Firestore emulator) |
| `npm run test:unit` | Frontend tests + backend unit tests |
| `npm run test:integration` | Backend REST tests against the Firestore emulator |
| `npm run verify` | typecheck → lint → unit → integration; non-zero exit on any failure |

**Test database.** Integration tests run only against an in-memory Firestore emulator that
`firebase emulators:exec` starts for the `demo-spendo-test` project. The setup refuses to run without
`FIRESTORE_EMULATOR_HOST`, or for a project id that does not start with `demo-` (the emulators reserve
those ids for projects with no real counterpart). Each test starts from an empty database. Firebase
Auth is replaced by an injected fake verifier, so tests need no real Firebase users.

CI (`.github/workflows/ci.yml`) runs the same steps on pushes and pull requests, with Java 21 and the
Firebase CLI. It needs no secrets and deploys nothing.

Manual end-to-end checks: [docs/acceptance-checklist.md](docs/acceptance-checklist.md).

## Production deployment (backend)

See [docs/firebase-migration.md](docs/firebase-migration.md) for the services, billing, expected cost
and deployment steps. The API is one HTTPS Cloud Function (`api`, region `me-west1`), assembled in
`server/functions/` by `npm --prefix server run build:functions`: compiled code and package manifests
only, so no `.env`, sources or tests are uploaded. Health checks: `GET /health` (process) and
`GET /health/ready` (Firestore).

## Android APK (direct install, not Play Store)

### Option A — EAS Build in the cloud (recommended)

EAS creates and stores the release signing keystore for you, so no key ever touches the repo.

```bash
npx eas-cli@latest login
npx eas-cli@latest init                          # links the project; adds the projectId to app config

# Public build-time config for the "preview" environment used by the preview profile:
npx eas-cli@latest env:set --environment preview --visibility plaintext --name EXPO_PUBLIC_API_URL --value https://api.your-domain.example
npx eas-cli@latest env:set --environment preview --visibility plaintext --name EXPO_PUBLIC_FIREBASE_API_KEY --value <web api key>
npx eas-cli@latest env:set --environment preview --visibility plaintext --name EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN --value <project>.firebaseapp.com
npx eas-cli@latest env:set --environment preview --visibility plaintext --name EXPO_PUBLIC_FIREBASE_PROJECT_ID --value <project id>
npx eas-cli@latest env:set --environment preview --visibility plaintext --name EXPO_PUBLIC_FIREBASE_APP_ID --value <app id>

npx eas-cli@latest build --platform android --profile preview   # → signed, installable .apk
```

When the build finishes, open the link on the phone (or download the `.apk`) and install it, or:

```bash
adb install path/to/build.apk
```

Answer **yes** when EAS offers to generate a new Android keystore on the first build. Back it up with
`npx eas-cli@latest credentials -p android`. The same key must sign every future update.
Profiles in `eas.json`: `development` (dev client APK), `preview` (release APK for testers),
`production` (the signed release APK installed on the phones; `APP_VARIANT=production`, EAS
environment `production`, versionCode incremented by EAS on every build).

The production API URL is `https://me-west1-spendo-budget.cloudfunctions.net/api`, set as the
production-only `EXPO_PUBLIC_API_URL` in EAS. The app adds `/api/...` to it.

### Option B — local build on this PC

```bash
npx expo prebuild --platform android --clean     # generates android/ (git-ignored, never edit by hand)
cd android
./gradlew assembleRelease                        # Windows: gradlew.bat assembleRelease
adb install app/build/outputs/apk/release/app-release.apk
```

The `EXPO_PUBLIC_*` values from `.env` are compiled in. Without extra setup the local release APK is
signed with the **debug** key, which is fine for installing on your own phone but not for distribution.
For a properly signed local APK, follow
[Create a release build locally](https://docs.expo.dev/guides/local-app-production/): generate an
upload keystore with `keytool`, keep it and its passwords **outside the repository**
(for example in `~/.gradle/gradle.properties`), and configure `signingConfigs` after prebuild.

### App identity

- Name: **Spendo** (`app.json` → `expo.name`); Android package: `com.tamarlaufer.spendo`.
  The package id is permanent once the app is published, so change it now if you prefer another.
- Bump `expo.version` for user-visible releases; EAS manages `versionCode` remotely
  (`appVersionSource: remote`, `autoIncrement` in the production profile).

## Windows build paths

**Known issue:** a local `gradlew assembleRelease` of this project from
`C:\Users\...\Documents\tamar\projects\budget` failed in the native C++ steps of
`expo-modules-core` and `react-native-reanimated` with
`ninja: error: manifest 'build.ninja' still dirty after 100 tries`. It is a Windows CMake/ninja
problem tied to long project paths, not an app error. EAS Build (Linux) is not affected. For local
native builds, clone the repo to a short path such as `C:\Dev\spendo`, run `npm ci` there, and delete
any `android/.cxx` folders before rebuilding.

Some Android native build tools also have problems with non-ASCII characters in paths. Prefer locations
such as `C:\Dev\budget-app` for the project and `C:\Android\Sdk` for the SDK. If build errors show
corrupted characters in paths under your user directory, set an ASCII-only Gradle home:

```powershell
$env:GRADLE_USER_HOME = "C:\GradleCache"
[Environment]::SetEnvironmentVariable("GRADLE_USER_HOME", "C:\GradleCache", "User")
```
