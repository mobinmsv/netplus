/**
 * Development fixture builder for the acceptance scenario.
 * It uses the public HTTP API, so every object goes through the same
 * validation/authorization path as the admin console. Test data only.
 */
import { writeFileSync } from "node:fs";

const BASE = process.env.NETPLUS_URL ?? "http://127.0.0.1:8080";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@netplus.local";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const USER_PASSWORD = process.env.USER_PASSWORD;
if (!ADMIN_PASSWORD || !USER_PASSWORD) {
  console.error("Set ADMIN_PASSWORD and USER_PASSWORD for the development fixture (no defaults are shipped).");
  process.exit(2);
}

let cookie = "";
let csrf = "";
let csrfCookie = "";
function absorbCookies(response) {
  const setCookies = response.headers.getSetCookie?.() ?? [];
  for (const raw of setCookies) {
    const [pair] = raw.split(";");
    const [name, ...rest] = pair.split("=");
    const value = rest.join("=");
    if (name === "np_session") cookie = `np_session=${value}`;
    if (name === "np_csrf") { csrf = value; csrfCookie = `np_csrf=${value}`; }
  }
}

async function request(path, { method = "GET", body } = {}) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = [cookie, csrfCookie].filter(Boolean).join("; ");
  if (csrf && !["GET", "HEAD"].includes(method)) headers["x-csrf-token"] = csrf;
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  absorbCookies(response);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status}: ${data?.error?.message ?? JSON.stringify(data)}`);
  }
  return data;
}

const login = await request("/auth/login", { method: "POST", body: { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
console.log(`admin: ${login.user.email} (mustChangePassword=${login.user.mustChangePassword})`);

const roles = await request("/admin/roles");
const userRole = roles.roles.find((role) => role.key === "user");
if (!userRole) throw new Error("user role not found");
const groups = await request("/admin/groups");
let groupId = groups.groups.find((group) => group.name === "پذیرش")?.id;
if (!groupId) {
  const created = await request("/admin/groups", { method: "POST", body: { name: "پذیرش", description: "گروه سناریوی پذیرش دسترسی" } });
  groupId = created.id;
}

const users = await request("/admin/users?pageSize=100");
async function ensureUser(email, displayName) {
  const existing = users.users.find((user) => user.email === email);
  if (existing) return existing.id;
  const created = await request("/admin/users", {
    method: "POST",
    body: {
      email,
      username: email.split("@")[0],
      displayName,
      password: USER_PASSWORD,
      roleId: userRole.id,
      groupIds: [],
      status: "active",
      mustChangePassword: false,
    },
  });
  console.log(`created user ${email}`);
  return created.id;
}
const userA = await ensureUser("user.a@netplus.local", "کاربر آلفا");
const userB = await ensureUser("user.b@netplus.local", "کاربر بتا");
const userC = await ensureUser("user.c@netplus.local", "کاربر گاما");

const apps = await request("/admin/applications?pageSize=100");
async function ensureApp(name, executablePath, description, category = "پذیرش") {
  const existing = apps.applications.find((application) => application.name === name);
  if (existing) return existing.id;
  const created = await request("/admin/applications", {
    method: "POST",
    body: {
      name,
      description,
      kind: "application",
      executablePath,
      arguments: "",
      workingDirectory: "",
      environment: {},
      icon: "",
      category,
      hostId: null,
      enabled: true,
      instanceLimit: 1,
      sessionTimeoutSeconds: 3600,
      idleTimeoutSeconds: 900,
      reuseSessions: false,
      policy: {
        clipboard: "disabled",
        fileTransfer: "disabled",
        printing: false,
        audio: true,
        microphone: false,
        allowedChildProcesses: [],
        allowedDirectories: [],
        allowedExtensions: [],
        fileSizeLimitMb: 100,
        network: "allow",
        captureMode: "window",
        sessionRecording: false,
      },
      schedule: null,
    },
  });
  console.log(`created application ${name}`);
  return created.id;
}
const appA = await ensureApp("App_A", "C:\\Windows\\System32\\charmap.exe", "برنامه‌ی آزمایشی آلفا");
const appB = await ensureApp("App_B", "C:\\Windows\\System32\\notepad.exe", "دفترچه‌ی آزمایشی بتا");
const appC = await ensureApp("App_C", "C:\\Windows\\System32\\charmap.exe", "برنامه‌ی آزمایشی گاما");

async function ensureAssignment(applicationId, principalType, principalId, effect = "allow") {
  const existing = await request(`/admin/applications/${applicationId}/assignments`);
  if (existing.assignments.some((assignment) => assignment.principal_type === principalType && assignment.principal_id === principalId)) return;
  await request(`/admin/applications/${applicationId}/assignments`, {
    method: "POST",
    body: { applicationId, principalType, principalId, effect, policyOverrides: {} },
  });
}
await ensureAssignment(appA, "user", userA);
await ensureAssignment(appB, "user", userB);
await ensureAssignment(appC, "user", userB);

// Mark group as intentionally unused for now; user B/C apps are direct, which
// makes the negative scenarios easy to reason about.
const token = await request("/admin/hosts/enrollment-tokens", { method: "POST", body: { expiresMinutes: 60 } });
writeFileSync(".data/demo-fixture.json", JSON.stringify({ users: { userA, userB, userC, password: USER_PASSWORD }, apps: { appA, appB, appC }, groupId, hostEnrollmentToken: token.token, expiresAt: token.expiresAt }, null, 2));
console.log("\nAcceptance fixture ready.");
console.log(`userA=${userA} userB=${userB} userC=${userC}`);
console.log(`apps: A=${appA} B=${appB} C=${appC}`);
console.log(`host enrollment token: ${token.token}`);
console.log("Saved to .data/demo-fixture.json");
