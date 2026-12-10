// End-to-end check against the Firebase emulators (demo project only): Auth emulator ID tokens,
// the `api` Cloud Function, Firestore. Synthetic TEST data only; the emulators are in-memory.
const PROJECT = "demo-spendo";
if (!PROJECT.startsWith("demo-")) throw new Error("demo projects only");
const AUTH = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1";
const BASE = `http://127.0.0.1:5001/${PROJECT}/me-west1/api`;

const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

async function signUp(email) {
  const res = await fetch(`${AUTH}/accounts:signUp?key=demo-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "test-password-1", returnSecureToken: true }),
  });
  const body = await res.json();
  if (!body.idToken) throw new Error(`sign-up failed: ${res.status}`);
  return body.idToken;
}

async function call(token, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, type, body: type.includes("json") ? await res.json() : await res.arrayBuffer() };
}

const health = await call(null, "GET", "/health/ready");
check("readiness reaches Firestore", health.status === 200);
check("no token is refused", (await call(null, "GET", "/api/auth/me")).status === 401);
check("forged token is refused", (await call("not-a-token", "GET", "/api/auth/me")).status === 401);

// Push-token registration on an empty database: the app may register its device before any other
// call, so the first request a new account makes here is the registration.
const FIRESTORE = `http://127.0.0.1:8085/v1/projects/${PROJECT}/databases/(default)/documents`;
async function storedDocs(collection) {
  // "Bearer owner" is the emulator's admin access; it bypasses the deny-all security rules.
  const res = await fetch(`${FIRESTORE}/${collection}?pageSize=300`, { headers: { Authorization: "Bearer owner" } });
  const body = await res.json();
  return (body.documents ?? []).map((d) => Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, Object.values(v)[0]])));
}
check("database starts empty", (await storedDocs("users")).length === 0 && (await storedDocs("pushDevices")).length === 0);

const pushToken = "ExponentPushToken[TEST-e2e-device]";
const device = { token: pushToken, platform: "android" };
const phoneOwner = await signUp("test-push-a@example.com");
check("device registers as a new account's first call (204)", (await call(phoneOwner, "PUT", "/api/notifications/devices", device)).status === 204);
const ownerId = (await call(phoneOwner, "GET", "/api/auth/me")).body.user.id;
let devices = await storedDocs("pushDevices");
check(
  "one device stored for that user, with the token and platform",
  devices.length === 1 && devices[0].userId === ownerId && devices[0].expoPushToken === pushToken && devices[0].platform === "android",
);
await call(phoneOwner, "PUT", "/api/notifications/devices", device);
check("registering the same token again keeps one device", (await storedDocs("pushDevices")).length === 1);
check("an invalid token is refused (400)", (await call(phoneOwner, "PUT", "/api/notifications/devices", { token: "not-a-token", platform: "android" })).status === 400);
check("registration without a sign-in is refused (401)", (await call(null, "PUT", "/api/notifications/devices", device)).status === 401);
const prefs = await call(phoneOwner, "PUT", "/api/notifications/preferences", { budgetAlertsEnabled: true });
check("budget-alert preference saves for a user without a household", prefs.status === 200 && prefs.body.budgetAlertsEnabled === true);

const otherAccount = await signUp("test-push-b@example.com");
await call(otherAccount, "PUT", "/api/notifications/devices", device);
const otherId = (await call(otherAccount, "GET", "/api/auth/me")).body.user.id;
devices = await storedDocs("pushDevices");
check("same phone, other account: the token moves to it", devices.length === 1 && devices[0].userId === otherId);
await call(phoneOwner, "DELETE", "/api/notifications/devices", { token: pushToken });
check("the previous account cannot remove the moved token", (await storedDocs("pushDevices")).length === 1);
check("sign-out removes the device (204)", (await call(otherAccount, "DELETE", "/api/notifications/devices", { token: pushToken })).status === 204);
check("no device left", (await storedDocs("pushDevices")).length === 0);

const token = await signUp("test-owner@example.com");
const me = await call(token, "GET", "/api/auth/me");
check("Auth emulator token is accepted; user created", me.status === 200 && me.body.membership === null, me.body.user?.email);
const again = await call(token, "GET", "/api/auth/me");
check("same Firebase account maps to the same user", again.body.user.id === me.body.user.id);

const household = await call(token, "POST", "/api/households", { name: "TEST home", withDefaultCategories: true });
check("household created with owner role", household.status === 201 && household.body.role === "OWNER");
const categories = await call(token, "GET", "/api/categories");
const food = categories.body.find((c) => c.name === "מזון");
check("default categories created", categories.status === 200 && categories.body.length === 9 && Boolean(food));

// Budget rollover: the current month in Israel, from the previous one.
const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "numeric" }).formatToParts(new Date());
const year = Number(parts.find((p) => p.type === "year").value);
const month = Number(parts.find((p) => p.type === "month").value);
const prev = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
const put = await call(token, "PUT", "/api/budgets", { categoryId: food.id, year: prev.year, month: prev.month, amountAgorot: 150000 });
check("previous month budget saved", put.status === 200 || put.status === 201, `status ${put.status}`);
const [b1, b2] = await Promise.all([
  call(token, "GET", `/api/budgets?year=${year}&month=${month}`),
  call(token, "GET", `/api/budgets?year=${year}&month=${month}`),
]);
check(
  "current month started from the previous one, once, under concurrent requests",
  b1.status === 200 && b2.status === 200 && b1.body.length === 1 && b2.body.length === 1 && b1.body[0].amountAgorot === 150000 && b1.body[0].id === b2.body[0].id,
);

// Import idempotency.
const date = `${year}-${String(month).padStart(2, "0")}-01`;
const imported = { type: "EXPENSE", amountAgorot: 7380, categoryId: food.id, description: "TEST import", transactionDate: date, importId: "cal-statement:TESTTESTTESTTESTTESTTEST" };
const firstImport = await call(token, "POST", "/api/transactions", imported);
const replay = await call(token, "POST", "/api/transactions", imported);
check("import creates once (201) and a replay returns it (200)", firstImport.status === 201 && replay.status === 200 && replay.body.id === firstImport.body.id);
const conflicting = await call(token, "POST", "/api/transactions", { ...imported, amountAgorot: 7381 });
check("same import id with another amount is refused (409)", conflicting.status === 409);
const listed = await call(token, "GET", `/api/transactions?year=${year}&month=${month}`);
check("one transaction listed, exact agorot, importId returned", listed.body.length === 1 && listed.body[0].amountAgorot === 7380 && listed.body[0].importId === imported.importId);

const exported = await call(token, "GET", "/api/transactions/export");
const bytes = new Uint8Array(exported.body);
check("Excel export is an xlsx file", exported.status === 200 && exported.type.includes("spreadsheetml") && bytes[0] === 0x50 && bytes[1] === 0x4b, `${bytes.length} bytes`);

const outsider = await signUp("test-outsider@example.com");
check("a user without a household gets no household data", (await call(outsider, "GET", "/api/transactions")).status === 403);
check("another user cannot read the transaction by id", (await call(outsider, "GET", `/api/transactions/${firstImport.body.id}`)).status === 403);

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
