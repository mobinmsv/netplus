const { app, BrowserWindow, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn, spawnSync, execFile } = require("node:child_process");

const TASK_NAME = "NetPlusHostAgent";
const SERVICES = ["NetPlusPostgres", "NetPlusAPI", "NetPlusTLS", "NetPlusHostAgent"];
const AUTOSTART = process.argv.includes("--autostart");
const STOP = process.argv.includes("--stop");

let mainWindow = null;

function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function installRoot() {
  const exeDir = path.dirname(process.execPath);
  const candidates = [
    process.env.NETPLUS_INSTALL_ROOT,
    path.resolve(exeDir, ".."),
    exeDir,
    path.resolve(__dirname, "../.."),
    path.resolve(__dirname, "../../.."),
  ];
  for (const dir of candidates.filter(Boolean)) {
    if (fs.existsSync(path.join(dir, "host-agent")) || fs.existsSync(path.join(dir, "server")) || fs.existsSync(path.join(dir, "scripts"))) {
      if (fs.existsSync(path.join(dir, "runtime", "node", "node.exe")) || fs.existsSync(path.join(dir, "host-agent"))) return dir;
    }
  }
  return null;
}

function helperPath() {
  const root = installRoot();
  const candidates = [];
  if (root) candidates.push(path.join(root, "scripts", "manager-helper.ps1"));
  candidates.push(path.resolve(__dirname, "../../installer/windows/scripts/manager-helper.ps1"));
  return firstExisting(candidates);
}

function localRoot() {
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "NetPlus");
}

function powershellExe() {
  return path.join(process.env.SystemRoot || process.env.WINDIR || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function agentPaths() {
  const root = localRoot();
  return {
    installDir: installRoot(),
    stateDir: path.join(root, "agent"),
    logsDir: path.join(root, "logs"),
    configPath: path.join(root, "agent", "agent.json"),
    pidPath: path.join(root, "agent", "agent.pid"),
    pairingUrlPath: path.join(root, "agent", "agent.json.pairing-url"),
  };
}

function readConfigSummary() {
  const { configPath } = agentPaths();
  try {
    if (!fs.existsSync(configPath)) return { server: null, name: null };
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    return {
      server: typeof parsed.server === "string" ? parsed.server : null,
      name: typeof parsed.name === "string" ? parsed.name : null,
    };
  } catch {
    return { server: null, name: null };
  }
}

function readPid() {
  try {
    const { pidPath } = agentPaths();
    if (!fs.existsSync(pidPath)) return 0;
    const value = Number.parseInt(fs.readFileSync(pidPath, "utf8").trim(), 10);
    return Number.isInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function pidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && error.code === "EPERM";
  }
}

function runQuiet(file, args) {
  const result = spawnSync(file, args, { windowsHide: true, encoding: "utf8", timeout: 8000 });
  return { ok: result.status === 0, stdout: String(result.stdout || ""), stderr: String(result.stderr || "") };
}

function latestLogTail() {
  const { logsDir } = agentPaths();
  try {
    if (!fs.existsSync(logsDir)) return { file: null, tail: "" };
    const files = fs
      .readdirSync(logsDir)
      .filter((name) => /^agent-.*\.log$/i.test(name))
      .map((name) => ({ name, mtimeMs: fs.statSync(path.join(logsDir, name)).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (!files.length) return { file: null, tail: "" };
    const filePath = path.join(logsDir, files[0].name);
    const content = fs.readFileSync(filePath, "utf8");
    const lines = content.split(/\r?\n/).slice(-80).join("\n");
    return { file: files[0].name, tail: lines.slice(-12000) };
  } catch {
    return { file: null, tail: "" };
  }
}

function agentStatus() {
  const paths = agentPaths();
  const enrolled = fs.existsSync(paths.configPath);
  const pid = readPid();
  const running = enrolled && pidAlive(pid);
  let pairingUrl = null;
  try {
    if (fs.existsSync(paths.pairingUrlPath)) {
      const value = fs.readFileSync(paths.pairingUrlPath, "utf8").trim();
      if (/^https?:\/\//i.test(value)) pairingUrl = value;
    }
  } catch {
    pairingUrl = null;
  }
  const config = readConfigSummary();
  const log = latestLogTail();
  const task = runQuiet("schtasks.exe", ["/Query", "/TN", TASK_NAME]);
  const legacyRun = runQuiet("reg.exe", [
    "query",
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    "/v",
    "NetPlusHostAgent",
  ]);
  const startupShortcut = path.join(
    process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    "Startup",
    "NetPlus Host Agent.lnk",
  );
  return {
    enrolled,
    running,
    pid: running ? pid : null,
    server: config.server,
    name: config.name,
    pairingUrl,
    installDir: paths.installDir,
    logsDir: paths.logsDir,
    logFile: log.file,
    logTail: log.tail,
    autostart: {
      enabled: task.ok || legacyRun.ok || fs.existsSync(startupShortcut),
      task: task.ok,
      legacyRun: legacyRun.ok,
      legacyShortcut: fs.existsSync(startupShortcut),
    },
    nodeAvailable: Boolean(paths.installDir && fs.existsSync(path.join(paths.installDir, "runtime", "node", "node.exe"))),
    agentAvailable: Boolean(paths.installDir && fs.existsSync(path.join(paths.installDir, "host-agent", "dist", "index.js"))),
  };
}

function startAgent({ pair = false, serverUrl = "", name = "" } = {}) {
  const paths = agentPaths();
  if (!paths.installDir) throw new Error("پوشه‌ی نصب NetPlus پیدا نشد");
  const nodeExe = path.join(paths.installDir, "runtime", "node", "node.exe");
  const agentDir = path.join(paths.installDir, "host-agent");
  const entry = path.join(agentDir, "dist", "index.js");
  if (!fs.existsSync(nodeExe)) throw new Error("اجرای Node همراه NetPlus پیدا نشد");
  if (!fs.existsSync(entry)) throw new Error("فایل عامل میزبان پیدا نشد");

  let effectiveServer = String(serverUrl || "").trim().replace(/\/+$/, "");
  let effectiveName = String(name || "").trim();
  if (pair) {
    let parsed;
    try {
      parsed = new URL(effectiveServer);
    } catch {
      throw new Error("نشانی سرور باید با http:// یا https:// شروع شود");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("نشانی سرور باید با http:// یا https:// شروع شود");
    }
    if (effectiveServer.length > 500) throw new Error("نشانی سرور بیش از حد طولانی است");
    if (effectiveName.length > 120) throw new Error("نام نمایشی بیش از حد طولانی است");
    if (!effectiveName) effectiveName = os.hostname();
    stopAgent();
  } else if (!fs.existsSync(paths.configPath)) {
    throw new Error("این رایانه هنوز به NetPlus متصل نشده است");
  } else {
    const summary = readConfigSummary();
    effectiveServer = summary.server || "";
    if (effectiveServer) {
      try {
        const parsed = new URL(effectiveServer);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          // keep for --allow-http check below
        }
      } catch {
        /* config server is validated by the agent itself */
      }
    }
  }

  fs.mkdirSync(paths.stateDir, { recursive: true });
  fs.mkdirSync(paths.logsDir, { recursive: true });
  if (pair) {
    try {
      fs.rmSync(paths.pairingUrlPath, { force: true });
    } catch {
      /* ignore */
    }
  }
  const args = [];
  if (pair) {
    args.push("dist/index.js", "--pair", "--server", effectiveServer, "--name", effectiveName, "--config", paths.configPath, "--isolation", "off");
  } else {
    args.push("dist/index.js", "--config", paths.configPath, "--isolation", "off");
  }
  if (/^http:\/\//i.test(effectiveServer)) args.push("--allow-http");

  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const logPath = path.join(paths.logsDir, `agent-${stamp}.log`);
  const logFd = fs.openSync(logPath, "a");
  const env = { ...process.env };
  const caddyRoot = path.join(process.env.ProgramData || "C:\\ProgramData", "NetPlus", "caddy-data", "pki", "authorities", "local", "root.crt");
  if (fs.existsSync(caddyRoot)) env.NODE_EXTRA_CA_CERTS = caddyRoot;
  try {
    const child = spawn(nodeExe, args, {
      cwd: agentDir,
      env,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", logFd, logFd],
    });
    child.unref();
    fs.writeFileSync(paths.pidPath, String(child.pid), "ascii");
  } finally {
    try {
      fs.closeSync(logFd);
    } catch {
      /* ignore */
    }
  }
  return agentStatus();
}

function stopAgent() {
  const paths = agentPaths();
  const pid = readPid();
  if (pid > 0 && pidAlive(pid)) {
    spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, encoding: "utf8", timeout: 10000 });
  }
  try {
    fs.rmSync(paths.pidPath, { force: true });
  } catch {
    /* ignore */
  }
  return agentStatus();
}

function psSingle(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function execFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

async function runHelper(action, payload = {}, elevated = false) {
  const helper = helperPath();
  if (!helper) throw new Error("ابزار مدیریت NetPlus پیدا نشد");
  const workDir = path.join(localRoot(), "manager");
  fs.mkdirSync(workDir, { recursive: true });
  const id = crypto.randomUUID();
  const payloadFile = path.join(workDir, `payload-${id}.json`);
  const resultFile = path.join(workDir, `result-${id}.json`);
  fs.writeFileSync(payloadFile, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 });
  const timeout = action === "settings-apply" ? 300000 : action === "admin-reset" ? 120000 : 90000;
  const env = { ...process.env };
  const root = installRoot();
  if (root) env.NETPLUS_INSTALL_ROOT = root;
  const ps = powershellExe();
  let execError = null;
  try {
    if (elevated) {
      const argString = `-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${helper}" -Action "${action}" -PayloadFile "${payloadFile}" -ResultFile "${resultFile}"`;
      const script = `Start-Process -FilePath ${psSingle(ps)} -ArgumentList ${psSingle(argString)} -Verb RunAs -Wait -WindowStyle Hidden`;
      try {
        await execFileAsync(ps, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
          windowsHide: true,
          timeout,
          maxBuffer: 8 * 1024 * 1024,
          env,
        });
      } catch (error) {
        execError = error;
      }
    } else {
      try {
        await execFileAsync(
          ps,
          ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper, "-Action", action, "-PayloadFile", payloadFile, "-ResultFile", resultFile],
          { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024, env },
        );
      } catch (error) {
        execError = error;
      }
    }
    if (fs.existsSync(resultFile)) {
      let result;
      try {
        result = JSON.parse(fs.readFileSync(resultFile, "utf8").replace(/^\uFEFF/, ""));
      } catch {
        throw new Error("پاسخ ابزار مدیریت خوانده نشد");
      }
      if (!result || result.ok !== true) throw new Error((result && result.error) || "عملیات ناموفق بود");
      return result;
    }
    if (execError) {
      const raw = [execError.stderr, execError.stdout, execError.message].filter(Boolean).join("\n");
      const detail = raw.replace(/^Error:\s*/i, "").trim().slice(-600);
      if (elevated) throw new Error("اجرای عملیات مدیریتی با دسترسی Administrator لغو یا ناموفق شد" + (detail ? ` (${detail})` : ""));
      throw new Error(detail || "ابزار مدیریت پاسخ نداد؛ دوباره تلاش کنید");
    }
    throw new Error("ابزار مدیریت نتیجه‌ای برنگرداند؛ دسترسی به پوشه‌ی ابزار مدیریت را بررسی کنید");
  } finally {
    for (const file of [payloadFile, resultFile]) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

function guardService(name, action) {
  if (!SERVICES.includes(name)) throw new Error("سرویس انتخاب‌شده مجاز نیست");
  if (!["start", "stop", "restart"].includes(action)) throw new Error("عملیات سرویس مجاز نیست");
}

function registerIpc() {
  ipcMain.handle("manager:state", async () => {
    return {
      appVersion: app.getVersion(),
      installRoot: installRoot(),
      agent: agentStatus(),
    };
  });
  ipcMain.handle("manager:services", async () => runHelper("status"));
  ipcMain.handle("manager:service", async (_event, name, action) => {
    guardService(name, action);
    return runHelper("service", { name, action }, true);
  });
  ipcMain.handle("manager:settings:get", async () => runHelper("settings-get"));
  ipcMain.handle("manager:settings:apply", async (_event, input) => {
    const clean = {};
    if (typeof input?.publicHost === "string") clean.publicHost = input.publicHost.trim();
    for (const key of ["httpPort", "tlsPort"]) {
      if (input?.[key] !== undefined) {
        const value = Number(input[key]);
        if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error("شماره‌ی پورت معتبر نیست");
        clean[key] = value;
      }
    }
    for (const key of ["useHttps", "lanHttp"]) {
      if (input?.[key] !== undefined) {
        if (typeof input[key] !== "boolean") throw new Error("مقدار تنظیمات معتبر نیست");
        clean[key] = input[key];
      }
    }
    return runHelper("settings-apply", clean, true);
  });
  ipcMain.handle("manager:admin:list", async () => runHelper("admin-list", {}, true));
  ipcMain.handle("manager:admin:reset", async (_event, input) => {
    const password = typeof input?.password === "string" ? input.password : "";
    if (password.length < 12 || password.length > 256) throw new Error("رمز عبور باید بین ۱۲ تا ۲۵۶ نویسه باشد");
    if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      throw new Error("رمز عبور باید حروف بزرگ، کوچک و رقم داشته باشد");
    }
    const username = String(input?.username ?? "").trim().toLowerCase();
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) throw new Error("نام کاربری معتبر نیست");
    const create = Boolean(input?.create);
    const userId = create ? null : String(input?.userId ?? "");
    if (!create && !/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("حساب سوپرادمین انتخاب‌شده معتبر نیست");
    const workDir = path.join(localRoot(), "manager");
    fs.mkdirSync(workDir, { recursive: true });
    const passwordFile = path.join(workDir, `admin-secret-${crypto.randomUUID()}.tmp`);
    fs.writeFileSync(passwordFile, `${password}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      return await runHelper("admin-reset", { create, userId, username, passwordFile }, true);
    } finally {
      try {
        fs.rmSync(passwordFile, { force: true });
      } catch {
        /* ignore */
      }
    }
  });
  ipcMain.handle("manager:agent:status", async () => agentStatus());
  ipcMain.handle("manager:agent:start", async () => startAgent({ pair: false }));
  ipcMain.handle("manager:agent:pair", async (_event, input) =>
    startAgent({ pair: true, serverUrl: String(input?.serverUrl ?? ""), name: String(input?.name ?? "") }),
  );
  ipcMain.handle("manager:agent:stop", async () => stopAgent());
  ipcMain.handle("manager:agent:autostart", async (_event, enabled) => {
    if (typeof enabled !== "boolean") throw new Error("مقدار اجرای خودکار معتبر نیست");
    const result = await runHelper("agent-autostart", { enabled, exePath: process.execPath }, true);
    return { ...result, status: agentStatus() };
  });
  ipcMain.handle("manager:agent:open-logs", async () => {
    const dir = agentPaths().logsDir;
    fs.mkdirSync(dir, { recursive: true });
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
    return { ok: true };
  });
  ipcMain.handle("manager:open-external", async (_event, url) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) throw new Error("نشانی خارجی مجاز نیست");
    await shell.openExternal(url);
    return { ok: true };
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 920,
    minHeight: 640,
    backgroundColor: "#0b1220",
    show: false,
    title: "NetPlus Manager",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("file://")) event.preventDefault();
  });
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"), {
    query: process.argv.includes("--host-agent") ? { tab: "agent" } : {},
  });
}

if (AUTOSTART || STOP) {
  app.whenReady().then(() => {
    try {
      if (STOP) {
        stopAgent();
      } else {
        const status = agentStatus();
        if (status.enrolled && !status.running) startAgent({ pair: false });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        fs.mkdirSync(agentPaths().logsDir, { recursive: true });
        fs.appendFileSync(path.join(agentPaths().logsDir, "manager-autostart.log"), `[${new Date().toISOString()}] ${message}\n`);
      } catch {
        /* ignore */
      }
    } finally {
      app.exit(0);
    }
  });
} else {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on("second-instance", () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
    app.whenReady().then(() => {
      registerIpc();
      createWindow();
    });
    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") app.quit();
    });
  }
}
