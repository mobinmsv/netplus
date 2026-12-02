const BASE = "http://127.0.0.1:8080";
let cookie = "";
let csrf = "";
let csrfCookie = "";
function absorb(response) {
  for (const raw of response.headers.getSetCookie?.() ?? []) {
    const [pair] = raw.split(";");
    const [name, ...rest] = pair.split("=");
    const value = rest.join("=");
    if (name === "np_session") cookie = `np_session=${value}`;
    if (name === "np_csrf") {
      csrf = value;
      csrfCookie = `np_csrf=${value}`;
    }
  }
}
async function request(path, { method = "GET", body } = {}) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = [cookie, csrfCookie].filter(Boolean).join("; ");
  if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  absorb(response);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
const password = process.env.ADMIN_PASSWORD;
if (!password) throw new Error("Set ADMIN_PASSWORD");
await request("/auth/login", { method: "POST", body: { identifier: process.env.ADMIN_EMAIL ?? "admin@netplus.local", password } });
const fixture = JSON.parse(await (await import("node:fs/promises")).readFile(".data/demo-fixture.json", "utf8"));
await request(`/admin/applications/${fixture.apps.appB}`, {
  method: "PATCH",
  body: { executablePath: String.raw`C:\Windows\System32\charmap.exe` },
});
const app = await request(`/admin/applications/${fixture.apps.appB}`);
console.log("App_B path:", JSON.stringify(app.application.executable_path));
