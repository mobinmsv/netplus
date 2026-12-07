/**
 * NetPlus Electron client.
 *
 * Security model:
 * - renderers are sandboxed with contextIsolation and no nodeIntegration
 * - setup.html gets the config bridge; portal windows get only print/getPrinters
 * - navigation is restricted to the configured portal origin
 * - new windows and external links are denied unless explicitly safe
 * - netplus:// deep links map to local routes only, never to a raw URL
 * - no remote module, no arbitrary IPC, no credential storage in renderer
 * - the web portal remains fully usable in a normal browser without this app
 */
import { app, BrowserWindow, Menu, Tray, ipcMain, session, shell, nativeImage, dialog } from "electron";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_NAME = "NetPlus";
const ADMIN_MODE = process.argv.includes("--admin");
const ALLOWED_EXTERNAL = new Set(["https:"]);
const PORTAL_PRELOAD = join(__dirname, "preload-portal.cjs");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STARTUP_ROUTE = process.argv.map((arg) => parseDeepLink(arg)).find(Boolean) ?? undefined;

let mainWindow = null;
let tray = null;
let config = null;

function configPath() {
  return join(app.getPath("userData"), "client.json");
}

function normalizeServer(input) {
  if (typeof input !== "string" || input.length < 8 || input.length > 2048) throw new Error("invalid server URL");
  const url = new URL(input);
  if (url.username || url.password) throw new Error("credentials are not allowed in the server URL");
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("server must use http(s)");
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol === "http:" && !local) throw new Error("plain HTTP is only allowed for a local development server");
  if (url.pathname !== "/" || url.search || url.hash) throw new Error("enter only the server origin, e.g. https://portal.example.ir");
  return url.origin;
}

function isTrustedOrigin(raw) {
  if (!config?.server) return false;
  try {
    return new URL(raw).origin === new URL(config.server).origin;
  } catch {
    return false;
  }
}

/** Only the two local setup/error documents may be navigated to via file://. */
function localPagePath(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== "file:" || url.username || url.password) return null;
    return fileURLToPath(url);
  } catch {
    return null;
  }
}

function isOwnLocalPage(raw) {
  const path = localPagePath(raw);
  return path === join(__dirname, "setup.html") || path === join(__dirname, "error.html");
}

/** IPC that can change the server profile is accepted only from setup.html. */
function isSetupFrame(event) {
  const raw = event.senderFrame?.url ?? event.sender.getURL();
  return localPagePath(raw) === join(__dirname, "setup.html");
}

/**
 * Anchored deep-link parser: only netplus://admin and netplus://session/<uuid>.
 * Returns a local route or null; the caller builds the URL from config.server.
 */
function parseDeepLink(raw) {
  if (typeof raw !== "string") return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "netplus:" || url.username || url.password || url.port || url.search || url.hash) return null;
  if (url.hostname === "admin" && url.pathname === "") return "/admin";
  if (url.hostname === "session" && url.pathname.startsWith("/") && UUID_RE.test(url.pathname.slice(1))) return "/session" + url.pathname;
  return null;
}

/** Reject anything that is not one of the two known local routes. */
function portalPath(route) {
  if (route === "/" || route === "/admin") return route;
  if (typeof route === "string" && route.startsWith("/session/") && UUID_RE.test(route.slice(9))) return route;
  return null;
}

async function loadConfig() {
  try {
    const parsed = JSON.parse(await readFile(configPath(), "utf8"));
    return { server: normalizeServer(parsed.server), admin: Boolean(parsed.admin) };
  } catch {
    return null;
  }
}

async function saveConfig(next) {
  const server = normalizeServer(next.server);
  config = { server, admin: Boolean(next.admin) };
  const path = configPath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ ...config, savedAt: new Date().toISOString() }, null, 2), { encoding: "utf8", mode: 0o600 });
  await chmod(path, 0o600).catch(() => undefined);
  return config;
}

function hardenSession() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    const allowed = permission === "clipboard-read" || permission === "clipboard-sanitized-write";
    callback(allowed && isTrustedOrigin(details.requestingUrl));
  });
  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if (permission !== "clipboard-read" && permission !== "clipboard-sanitized-write") return false;
    return isTrustedOrigin(requestingOrigin);
  });
}

function hardenWebContents(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isTrustedOrigin(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1280,
          height: 800,
          webPreferences: {
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            preload: PORTAL_PRELOAD,
          },
        },
      };
    }
    try {
      const parsed = new URL(url);
      if (ALLOWED_EXTERNAL.has(parsed.protocol)) void shell.openExternal(parsed.toString());
    } catch {
      /* ignore invalid URL */
    }
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isOwnLocalPage(url)) return;
    if (!isTrustedOrigin(url)) {
      event.preventDefault();
      try {
        const parsed = new URL(url);
        if (ALLOWED_EXTERNAL.has(parsed.protocol)) void shell.openExternal(parsed.toString());
      } catch {
        /* ignore */
      }
    }
  });
  // Server-side redirects must not escape the configured origin either. Do not
  // auto-open an external redirect; a compromised trusted page could abuse it.
  contents.on("will-redirect", (event, url) => {
    if (isOwnLocalPage(url)) return;
    if (!isTrustedOrigin(url)) event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

function createWindow(url, { width = 1280, height = 820, title = "NetPlus" } = {}) {
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 900,
    minHeight: 600,
    title,
    backgroundColor: "#11121f",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: PORTAL_PRELOAD,
    },
  });
  hardenWebContents(win.webContents);
  win.once("ready-to-show", () => win.show());
  win.webContents.on("did-fail-load", (_event, code, description, validatedURL) => {
    if (validatedURL === url) {
      void win.loadFile(join(__dirname, "error.html"), { query: { code: String(code), description } }).catch(() => undefined);
    }
  });
  void win.loadURL(url);
  return win;
}

function createSetupWindow() {
  const win = new BrowserWindow({
    width: 620,
    height: 620,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: "NetPlus · Server setup",
    backgroundColor: "#11121f",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: join(__dirname, "preload.cjs"),
    },
  });
  hardenWebContents(win.webContents);
  void win.loadFile(join(__dirname, "setup.html"), { query: { admin: ADMIN_MODE ? "1" : "0" } });
  return win;
}

function buildMenu() {
  return Menu.buildFromTemplate([
    {
      label: "NetPlus",
      submenu: [
        { id: "open-portal", label: "Open portal", click: () => openPortal("/") },
        { id: "open-admin", label: "Open admin center", click: () => openPortal("/admin") },
        { label: "Server setup…", click: () => { if (mainWindow) mainWindow.close(); createSetupWindow(); } },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { label: "View", submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" }] },
    { label: "Help", submenu: [{ label: "About NetPlus", click: () => void dialog.showMessageBox({ type: "info", title: "About NetPlus", message: `NetPlus Client ${app.getVersion()}`, detail: "Pre-release Electron client. Core browser access does not require this app. Remote printing, OS isolation and signed updates are not complete. See the project documentation for limitations." }) }] },
  ]);
}

function openPortal(route = (ADMIN_MODE || config?.admin) ? "/admin" : "/") {
  if (!config?.server) {
    if (mainWindow) mainWindow.close();
    mainWindow = createSetupWindow();
    return;
  }
  const path = portalPath(route);
  if (!path) return;
  if (mainWindow) mainWindow.close();
  mainWindow = createWindow(config.server + path);
  mainWindow.on("closed", () => { mainWindow = null; });
}

function createTray() {
  const iconPath = join(__dirname, "..", "build", "tray.png");
  try {
    tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }));
    tray.setToolTip("NetPlus");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open NetPlus", click: () => openPortal() },
      { label: "Server setup…", click: () => { if (mainWindow) mainWindow.close(); createSetupWindow(); } },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]));
    tray.on("double-click", () => openPortal());
  } catch {
    /* tray is optional; continue without it */
  }
}

function registerIpc() {
  ipcMain.handle("netplus:get-config", (event) => {
    if (!isSetupFrame(event)) throw new Error("untrusted sender");
    return { server: config?.server ?? "", admin: Boolean(config?.admin), platform: process.platform, versions: { electron: process.versions.electron, chrome: process.versions.chrome } };
  });
  ipcMain.handle("netplus:save-config", async (event, input) => {
    if (!isSetupFrame(event)) throw new Error("untrusted sender");
    if (!input || typeof input !== "object") throw new Error("invalid configuration");
    const saved = await saveConfig({ server: input.server, admin: Boolean(input.admin) });
    setImmediate(() => openPortal());
    return saved;
  });
  ipcMain.handle("netplus:get-printers", async (event) => {
    if (!isTrustedOrigin(event.senderFrame?.url ?? "")) return [];
    const printers = await event.sender.getPrintersAsync();
    return printers.map((printer) => ({ name: printer.name, displayName: printer.displayName, isDefault: printer.isDefault }));
  });
  ipcMain.handle("netplus:print", async (event) => {
    if (!isTrustedOrigin(event.senderFrame?.url ?? "")) throw new Error("untrusted origin");
    event.sender.print({ silent: false, printBackground: true });
  });
  ipcMain.handle("netplus:open-external", async (event, rawUrl) => {
    if (!isTrustedOrigin(event.senderFrame?.url ?? "")) throw new Error("untrusted origin");
    const url = new URL(String(rawUrl));
    if (!ALLOWED_EXTERNAL.has(url.protocol)) throw new Error("only https links are allowed");
    await shell.openExternal(url.toString());
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    // A deep link may only select a local route on the configured server. It can
    // never repoint the client at an attacker-controlled URL; anything else is
    // ignored and the normal startup route is used.
    const route = argv.map(parseDeepLink).find(Boolean) ?? undefined;
    openPortal(route);
  });

  app.whenReady().then(async () => {
    app.setName(APP_NAME);
    config = await loadConfig();
    hardenSession();
    registerIpc();
    Menu.setApplicationMenu(buildMenu());
    createTray();
    openPortal(STARTUP_ROUTE);
    app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) openPortal(); });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("web-contents-created", (_event, contents) => hardenWebContents(contents));
}

// Deep link registration is best-effort; unsigned development builds may not register.
if (process.defaultApp) {
  app.setAsDefaultProtocolClient("netplus", process.execPath, [join(process.cwd(), "src/main.mjs")]);
} else {
  app.setAsDefaultProtocolClient("netplus");
}
