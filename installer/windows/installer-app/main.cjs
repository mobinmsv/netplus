const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");

const APP_VERSION = "0.1.0-beta.7";
const DEFAULT_INSTALL_DIR = "C:\\Program Files\\NetPlus";
const DEFAULT_DATA_DIR = "C:\\ProgramData\\NetPlus";
let mainWindow = null;
let installing = false;
let embeddedScripts = null;
try {
  embeddedScripts = require(path.join(process.resourcesPath, "app", "embedded-scripts.cjs"));
} catch {
  /* fall back to extracted app/scripts copies */
}

function isAdmin() {
  try {
    return spawnSync("fltmc.exe", [], { windowsHide: true, timeout: 5000 }).status === 0;
  } catch {
    return false;
  }
}

function resourcesRoot() {
  return process.resourcesPath;
}

function payloadRoot() {
  return process.env.NETPLUS_INSTALLER_PAYLOAD || path.join(resourcesRoot(), "payload");
}

function writeEmbeddedScript(name) {
  const raw =
    embeddedScripts && typeof embeddedScripts[name] === "string"
      ? embeddedScripts[name].replace(/^\uFEFF/, "")
      : "";
  if (!raw) throw new Error("اسکریپت نصب در بسته پیدا نشد");
  const dir = path.join(localRoot(), "installer", "scripts");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const content = "\uFEFF" + raw;
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== content) {
    fs.writeFileSync(file, content, "utf8");
  }
  return file;
}

function installScriptPath() {
  if (process.env.NETPLUS_INSTALLER_SCRIPT && fs.existsSync(process.env.NETPLUS_INSTALLER_SCRIPT)) {
    return process.env.NETPLUS_INSTALLER_SCRIPT;
  }
  if (embeddedScripts) {
    try {
      writeEmbeddedScript("uninstall-netplus.ps1");
      return writeEmbeddedScript("install-payload.ps1");
    } catch {
      /* fall back to extracted copies below */
    }
  }
  const extracted = path.join(resourcesRoot(), "app", "scripts", "install-payload.ps1");
  if (fs.existsSync(extracted)) return extracted;
  return writeEmbeddedScript("install-payload.ps1");
}

function powershellExe() {
  return path.join(process.env.SystemRoot || process.env.WINDIR || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function localRoot() {
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "NetPlus");
}

function cleanString(value, max = 200) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function validPort(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

function validHostname(value) {
  if (!value || value.length > 253) return false;
  if (/\s|[\u0000-\u001f\u007f]/.test(value)) return false;
  // Hostname, IPv4 or bracketed IPv6; no scheme/port/path here (ports are separate fields).
  return /^[A-Za-z0-9.[\]:_-]+$/.test(value);
}

function normalizeConfig(input) {
  const mode = ["full", "server", "hostagent"].includes(input?.mode) ? input.mode : null;
  if (!mode) throw new Error("نوع نصب انتخاب نشده است");
  const installDir = cleanString(input.installDir, 260) || DEFAULT_INSTALL_DIR;
  const dataDir = cleanString(input.dataDir, 260) || DEFAULT_DATA_DIR;
  if (!/^[A-Za-z]:\\/.test(installDir) || /[\\/]$/.test(installDir) === false) {
    // normalize trailing slash is fine; only reject non-absolute paths
  }
  if (!/^[A-Za-z]:\\/.test(installDir)) throw new Error("مسیر نصب باید یک مسیر مطلق ویندوز باشد");
  if (!/^[A-Za-z]:\\/.test(dataDir)) throw new Error("مسیر داده باید یک مسیر مطلق ویندوز باشد");

  const config = { mode, installDir, dataDir };
  if (mode === "hostagent") return config;

  const networkMode = ["loopback", "lan-https", "lan-http"].includes(input?.networkMode)
    ? input.networkMode
    : null;
  if (!networkMode) throw new Error("حالت شبکه انتخاب نشده است");
  const publicHost = cleanString(input.publicHost, 253) || "localhost";
  if (!validHostname(publicHost)) throw new Error("نام میزبان عمومی معتبر نیست");
  const httpPort = validPort(input.httpPort);
  const databasePort = validPort(input.databasePort);
  const tlsPort = validPort(input.tlsPort);
  if (!httpPort) throw new Error("پورت HTTP/API باید بین ۱ تا ۶۵۵۳۵ باشد");
  if (!databasePort) throw new Error("پورت PostgreSQL باید بین ۱ تا ۶۵۵۳۵ باشد");
  if (!tlsPort) throw new Error("پورت HTTPS باید بین ۱ تا ۶۵۵۳۵ باشد");
  if (networkMode === "lan-https" && databasePort === tlsPort) throw new Error("پورت پایگاه‌داده نباید با پورت HTTPS برابر باشد");
  if (networkMode !== "lan-https" && databasePort === httpPort) throw new Error("پورت پایگاه‌داده نباید با پورت API برابر باشد");

  const adminUsername = cleanString(input.adminUsername, 40).toLowerCase();
  if (!/^[A-Za-z0-9._-]{3,20}$/.test(adminUsername)) {
    throw new Error("نام کاربری مدیر باید ۳ تا ۲۰ نویسهٔ لاتین باشد");
  }
  const adminPassword = typeof input.adminPassword === "string" ? input.adminPassword : "";
  if (adminPassword.length < 12 || adminPassword.length > 256) throw new Error("رمز عبور مدیر باید حداقل ۱۲ نویسه باشد");
  if (!/[a-z]/.test(adminPassword) || !/[A-Z]/.test(adminPassword) || !/\d/.test(adminPassword)) {
    throw new Error("رمز عبور مدیر باید حرف بزرگ، حرف کوچک و رقم داشته باشد");
  }
  const certFile = cleanString(input.certFile, 1024);
  const keyFile = cleanString(input.keyFile, 1024);
  if ((certFile && !keyFile) || (!certFile && keyFile)) throw new Error("گواهی و کلید خصوصی باید با هم وارد شوند");
  for (const file of [certFile, keyFile]) {
    if (file && !/^[A-Za-z]:\\/.test(file)) throw new Error("مسیر گواهی/کلید باید مطلق باشد");
    if (file && !fs.existsSync(file)) throw new Error(`فایل گواهی/کلید پیدا نشد: ${file}`);
  }
  return {
    ...config,
    networkMode,
    publicHost: networkMode === "loopback" ? "localhost" : publicHost,
    httpPort,
    databasePort,
    tlsPort,
    useHttps: networkMode === "lan-https",
    lanHttp: networkMode === "lan-http",
    bindAll: networkMode !== "loopback",
    allowFirewall: networkMode !== "loopback",
    trustLocalCa: Boolean(input.trustLocalCa) && networkMode === "lan-https",
    startService: input.startService !== false,
    certFile,
    keyFile,
    adminUsername,
    adminPassword,
  };
}

function registerIpc() {
  ipcMain.handle("installer:state", async () => ({
    version: APP_VERSION,
    admin: isAdmin(),
    defaults: {
      installDir: DEFAULT_INSTALL_DIR,
      dataDir: DEFAULT_DATA_DIR,
    },
    payloadAvailable: fs.existsSync(path.join(payloadRoot(), "server")) && fs.existsSync(path.join(payloadRoot(), "manager-app")),
  }));

  ipcMain.handle("installer:minimize", async () => {
    if (mainWindow) mainWindow.minimize();
    return { ok: true };
  });

  ipcMain.handle("installer:close", async () => {
    if (mainWindow) mainWindow.close();
    return { ok: true };
  });

  ipcMain.handle("installer:browse-path", async (_event, input) => {
    const kind = input?.kind === "file" ? "file" : "directory";
    const title = cleanString(input?.title, 120) || (kind === "file" ? "انتخاب فایل" : "انتخاب پوشه");
    const properties = kind === "file" ? ["openFile"] : ["openDirectory", "createDirectory"];
    const result = await dialog.showOpenDialog(mainWindow, {
      title,
      properties,
      defaultPath: cleanString(input?.defaultPath, 260) || undefined,
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true, path: null };
    return { ok: true, path: result.filePaths[0] };
  });

  ipcMain.handle("installer:start", async (event, input) => {
    if (installing) throw new Error("نصب دیگری در حال اجراست");
    if (!isAdmin()) throw new Error("برای نصب، برنامه باید با دسترسی Administrator اجرا شود");
    if (!fs.existsSync(installScriptPath())) throw new Error("اسکریپت نصب در بسته پیدا نشد");
    if (!fs.existsSync(payloadRoot())) throw new Error("فایل‌های نصب (payload) پیدا نشد");
    const config = normalizeConfig(input);
    installing = true;
    const workDir = path.join(localRoot(), "installer");
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(path.join(workDir, "logs"), { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const logPath = path.join(workDir, "logs", `install-${stamp}.log`);
    const configPath = path.join(workDir, `install-${crypto.randomUUID()}.json`);
    const resultPath = path.join(workDir, `result-${crypto.randomUUID()}.json`);
    const configPayload = {
      installDir: config.installDir,
      dataDir: config.dataDir,
      publicHost: config.publicHost,
      httpPort: config.httpPort,
      databasePort: config.databasePort,
      bindAll: config.bindAll,
      allowFirewall: config.allowFirewall,
      embeddedDatabase: true,
      createDatabase: true,
      runSeed: true,
      adminUsername: config.adminUsername,
      adminPassword: config.adminPassword,
      useHttps: config.useHttps,
      lanHttp: config.lanHttp,
      tlsPort: config.tlsPort,
      certFile: config.certFile,
      keyFile: config.keyFile,
      trustLocalCa: config.trustLocalCa,
      startService: config.startService,
      buildOnly: true,
    };
    // The config file contains the one-time initial password: restricted ACL + delete afterwards.
    fs.writeFileSync(configPath, JSON.stringify(configPayload), { encoding: "utf8", mode: 0o600 });
    const logStream = fs.createWriteStream(logPath, { flags: "a" });
    const sendProgress = (line) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("installer:progress", { line });
    };
    try {
      const args = [
        "-NoLogo",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        installScriptPath(),
        "-PayloadRoot",
        payloadRoot(),
        "-RuntimeRoot",
        path.dirname(process.execPath),
        "-Mode",
        config.mode,
        "-InstallDir",
        config.installDir,
        "-DataDir",
        config.dataDir,
        "-ConfigPath",
        configPath,
        "-ResultPath",
        resultPath,
      ];
      const exitCode = await new Promise((resolve) => {
        const child = spawn(powershellExe(), args, {
          windowsHide: true,
          env: { ...process.env, NETPLUS_INSTALLER_APP_VERSION: APP_VERSION },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let buffer = "";
        const onData = (chunk) => {
          const text = chunk.toString("utf8").replace(/\r/g, "");
          logStream.write(text);
          buffer += text;
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            const clean = line.trim();
            if (clean) sendProgress(clean);
          }
        };
        child.stdout.on("data", onData);
        child.stderr.on("data", onData);
        child.on("error", (error) => {
          logStream.write(`\n[installer] spawn error: ${error.message}\n`);
          resolve(1);
        });
        child.on("close", (code) => {
          if (buffer.trim()) sendProgress(buffer.trim());
          resolve(typeof code === "number" ? code : 1);
        });
      });
      let result = null;
      if (fs.existsSync(resultPath)) {
        result = JSON.parse(fs.readFileSync(resultPath, "utf8").replace(/^\uFEFF/, ""));
      }
      if (exitCode !== 0 || !result || result.ok !== true) {
        const detail = result && result.error ? String(result.error) : `کد خروج ${exitCode}`;
        throw new Error(`${detail}\nگزارش کامل: ${logPath}`);
      }
      return { ...result, logPath };
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : String(error));
    } finally {
      installing = false;
      for (const file of [configPath, resultPath]) {
        try {
          fs.rmSync(file, { force: true });
        } catch {
          /* ignore */
        }
      }
      try {
        await new Promise((resolve) => logStream.end(resolve));
      } catch {
        /* ignore */
      }
    }
  });

  ipcMain.handle("installer:open-manager", async (_event, installDir) => {
    const dir = cleanString(installDir, 260) || DEFAULT_INSTALL_DIR;
    const exe = path.join(dir, "manager", "NetPlusManager.exe");
    if (!fs.existsSync(exe)) throw new Error("NetPlus Manager در مسیر نصب پیدا نشد");
    const error = await shell.openPath(exe);
    if (error) throw new Error(error);
    return { ok: true };
  });
}

function createWindow() {
  const iconPath = path.join(resourcesRoot(), "app", "assets", "netplus-paper.ico");
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 740,
    minWidth: 860,
    minHeight: 640,
    frame: false,
    backgroundColor: "#f8f7f4",
    title: "نصب NetPlus",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: false,
    webPreferences: {
      preload: path.join(resourcesRoot(), "app", "preload.cjs"),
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
  mainWindow.loadFile(path.join(resourcesRoot(), "app", "renderer", "index.html"));
}

function scheduleTempCleanup() {
  const root = path.dirname(process.execPath);
  const normalized = root.toLowerCase();
  if (!normalized.includes("\\temp\\netplus-setup-")) return;
  try {
    spawn(
      "cmd.exe",
      [
        "/d",
        "/s",
        "/c",
        `%SystemRoot%\\System32\\ping.exe -n 3 127.0.0.1 >nul & %SystemRoot%\\System32\\tasklist.exe /FI "IMAGENAME eq NetPlusInstaller.exe" 2>nul | %SystemRoot%\\System32\\find.exe /I "NetPlusInstaller.exe" >nul & if errorlevel 1 rmdir /s /q "${root}"`,
      ],
      { detached: true, windowsHide: true, stdio: "ignore" },
    ).unref();
  } catch {
    /* ignore */
  }
}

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
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => {
    scheduleTempCleanup();
  });
}
