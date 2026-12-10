# Moving the backend to Firebase (Cloud Functions + Firestore)

Branch: `feature/firebase-migration`. Provisioned and deployed to `spendo-budget` on 2026-12-10
(see [Deployed configuration](#deployed-configuration-2026-12-10)).

## What changed

| | Before | After |
| --- | --- | --- |
| API | Express on Render (suspended) | The same Express app as one HTTPS Cloud Function, `api`, 2nd gen, region `me-west1` (Tel Aviv) |
| Database | PostgreSQL + Prisma | Cloud Firestore, accessed only by the API through the Admin SDK |
| Identity | Firebase Authentication | Unchanged: same project, same accounts |
| API contract | `shared/api.ts` | Unchanged: same routes, request validation, DTOs, error codes, UUID ids |
| Mobile app | | No code change. Only `EXPO_PUBLIC_API_URL` changes, to the function's URL |

Everything above the repositories (routes, middleware, validators, services, serializers) is the code
that was already tested. Only the repositories and three Prisma transactions were rewritten. The
rules that must hold under concurrency are Firestore transactions on keyed documents:

- **One household per user**: membership lives on the user's document. Creating a household and
  accepting an invitation are transactions on that document.
- **Import idempotency**: an imported transaction's document id is derived from its import id. A
  replay returns the original (200); the same id with a different amount or type is refused (409).
- **Budget rollover**: one transaction reads the month's marker, its budgets, the previous month and
  the active categories, then copies the amounts once. Concurrent requests from both phones copy once.
  Asia/Jerusalem month as before.
- **Budget alerts**: one document per category, month and threshold; creating it is the claim.
  On Cloud Functions the response waits for the alert work, because work left running after a
  response may never finish there.
- **Unique names** (categories, payment methods, subcategories per category): claim documents.
- **Household access control**: household data lives under `households/{id}/…`. The household
  always comes from the caller's membership, never from the request. Security rules deny every
  direct client read and write.
- **Money**: integer agorot, stored as Firestore integers and summed with integer arithmetic.
- **Excel export**: the same workbook, built from one consistent read-only snapshot.

Firestore layout: [`server/src/db/models.ts`](../server/src/db/models.ts). No query needs a
composite index, so `firestore.indexes.json` is empty and deploying cannot fail on a missing index.

### Verified locally (emulators only, `demo-` projects that cannot reach a real one)

- **Server tests:** all 228 pass against the Firestore emulator. That is the previous 221, adapted,
  plus 7 new ones:
  - the export's content and household isolation;
  - name uniqueness under renames and concurrent creates;
  - a 1,220-transaction month cut at 1,000 inside one date.
- **End-to-end:** 26 checks on the Auth, Firestore and Functions emulators together, starting from an
  empty database: real ID-token verification, the actual function entry point, push-token
  registration (a new account's first call, re-registration, moving a token between accounts,
  sign-out removal), rollover under concurrent requests, import replay/conflict, export, and
  cross-user refusal. Run with `npm --prefix server run test:e2e`.

## What carries over, and what to recreate

**Kept**: Firebase Authentication accounts and passwords. Nothing is deleted from Firebase Auth. A
user's Spendo id is derived from their Firebase uid, so signing in again finds the same user.

**Not migrated, by decision**: the old expense and income history, budget alert history, invitations.
Development TEST data is not copied (the new database starts empty).

**To recreate after the first sign-in** (in the app, about 10 minutes):

1. **Household**: the first person creates it. The app offers the 9 default categories.
2. **Partner**: invite their email. They accept after signing in; a verified email is required.
3. **Categories**: any custom categories or renamed defaults, their subcategories, and any
   categories that were deactivated.
4. **Payment methods.**
5. **Budgets for the current month.** From next month on, the rollover copies them automatically.
6. **Per person**: the display name, and the budget-alerts switch (Settings, off by default).

Nothing else needs doing:
- Push-notification devices register again on their own when the app starts.
- What lives only on the phone stays there: app lock, category usage counts, captured payment
  notifications waiting for approval.

I could not list the production household's actual categories, methods or budgets. Render is
suspended and, as you asked, was not resumed.

## Proposed Firebase services

In the existing Firebase project (the one the app signs in to, so tokens stay valid):

| Service | Use | Setting |
| --- | --- | --- |
| Cloud Functions for Firebase (2nd gen) | The API | `me-west1`, 256 MiB, 0 to 2 instances, 60 s timeout |
| Cloud Firestore (Standard), the `(default)` database | All data | `me-west1` |
| Firebase Authentication | Sign-in | Already in use |
| Cloud Build, Artifact Registry | Used by every functions deploy | Cleanup policy: keep 1 day of images |
| Cloud Logging | Function logs | Defaults |

The Firestore location is permanent once chosen. If the project already has a default resource
location other than `me-west1`, Firestore must use that location, and the function's region should
be set to match. I will check this before creating anything.

## Billing requirements

- **Cloud Functions needs the Blaze (pay-as-you-go) plan.** A billing account with a payment card
  must be linked to the project. Spark (free) cannot run functions.
- On Blaze, the same no-cost quotas apply first. Firestore, Authentication, Functions and Cloud Build
  all have no-cost tiers (below).
- A Google Cloud **budget alert** (for example $1/month) notifies you by email when spending passes it.
  It does **not** stop charges. The real cost protection is in the setup: at most 2 function
  instances, no minimum instances, and a 1-day image cleanup policy.

## Expected cost for two users

No-cost quotas on Blaze (Firebase pricing page and docs, read 2026-12-10):

| Item | No-cost quota | Two-person estimate |
| --- | --- | --- |
| Functions invocations | 2M / month | About 3,000–6,000 / month |
| Functions compute | 400K GB-s and 200K CPU-s / month | Well under 1% |
| Functions outbound data | 5 GB / month | Under 0.1 GB (Excel exports are a few KB) |
| Firestore document reads | 50,000 / day | About 2,000–8,000 / day (a month view reads about 100–200 documents) |
| Firestore writes / deletes | 20,000 / day each | Dozens a day |
| Firestore storage | 1 GiB | Under 10 MB per year of use |
| Authentication | 50K monthly active users | 2 |
| Cloud Build | 120 build-minutes / day | About 3 minutes per deploy |
| Artifact Registry | 0.5 GiB storage | One image of about 0.1–0.2 GiB, with the cleanup policy |

**Expected: $0 per month**, with at most a few cents if container images ever exceed 0.5 GiB (about
$0.10 per GiB-month). Firestore's free quota covers one database per project; this would be that one.
I could not load Google Cloud's per-region Firestore price table, so the paid rates for `me-west1` are
unconfirmed. They only matter above the free quota, which two users stay far below.

## Deployment steps

1. **You**: link a billing account (Blaze) to the Firebase project. Optionally add a budget alert.
2. Create Firestore (`(default)`, Standard, `me-west1`, or the project's existing location).
3. `firebase deploy --only firestore:rules,firestore:indexes,functions --project <project-id>`, from the
   repository root. The predeploy step builds `server/functions/`. `.firebaserc` defaults to
   `demo-spendo` on purpose, so a deploy without `--project` cannot reach the real project.
4. `firebase functions:artifacts:setpolicy --location me-west1 --days 1`.
5. Check `GET <function URL>/health/ready`.
6. Set the EAS production environment's `EXPO_PUBLIC_API_URL` to the function URL, then build the
   production APK.
7. On the phone: sign in, then recreate the household and settings (above), and run the smoke test:
   - Cal import, including a re-import;
   - budget rollover;
   - Excel export.

Render stays as it is (suspended, not deleted) until you decide otherwise.

## Deployed configuration (2026-12-10)

Project `spendo-budget` (the project the production app signs in to). Billing was already enabled.
There was no Firestore database and no legacy default location before this.

| | Setting |
| --- | --- |
| Firestore | `(default)`, Standard edition, Native mode, `me-west1`. Delete protection on; point-in-time recovery off |
| Security rules | `firestore.rules` released: every direct client read and write is denied |
| Indexes | None (no query needs a composite index) |
| Function | `api`, 2nd gen, Node.js 22, `me-west1`, 256 MiB, 1 vCPU, 60 s timeout, concurrency 80, min 0 / max 2 instances, public invoker (every `/api` route still verifies a Firebase ID token) |
| Function secrets | None. The project id comes from the runtime. Expo enhanced push security is off for `@tamarlaufer/spendo`, so no `EXPO_ACCESS_TOKEN` is needed |
| Artifact Registry | `gcf-artifacts` in `me-west1`, cleanup policy deletes images older than 1 day |

**API base URL** (`EXPO_PUBLIC_API_URL`, EAS `production` environment only):
`https://me-west1-spendo-budget.cloudfunctions.net/api`. The app builds `<base>/api/<path>`; the
function receives `/api/<path>`. The EAS variable that preview and production used to share was
split: preview keeps the Render URL, production has its own variable.

Checks on the deployed API:
- `/health` and `/health/ready` return 200; the second confirms the function reaches Firestore.
- All 33 request URLs the app builds reach the API's token check and are refused without a token
  (401). A path without the `/api` prefix returns the API's 404.
- A forged token is refused (401).
- Direct Firestore REST reads and writes are refused (403).
