(() => {
  "use strict";

  const api = window.netplusInstaller;
  const $ = (id) => document.getElementById(id);
  let state = null;
  let stepIndex = 0;
  let busy = false;
  let result = null;
  let progressLines = [];
  let unsubscribe = null;

  const STEPS = [
    { key: "mode", label: "نوع نصب" },
    { key: "network", label: "شبکه و پورت‌ها" },
    { key: "admin", label: "حساب مدیر" },
    { key: "review", label: "بازبینی و نصب" },
  ];

  const config = {
    mode: "full",
    installDir: "C:\\Program Files\\NetPlus",
    dataDir: "C:\\ProgramData\\NetPlus",
    networkMode: "loopback",
    publicHost: "localhost",
    httpPort: 8080,
    databasePort: 55432,
    tlsPort: 8443,
    certFile: "",
    keyFile: "",
    trustLocalCa: true,
    startService: true,
    adminUsername: "",
    adminPassword: "",
    adminPasswordConfirm: "",
  };

  function activeSteps() {
    if (config.mode === "hostagent") {
      return STEPS.filter((step) => step.key === "mode" || step.key === "review");
    }
    return STEPS;
  }

  function currentStep() {
    const steps = activeSteps();
    if (stepIndex >= steps.length) stepIndex = steps.length - 1;
    return steps[stepIndex];
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function notify(message) {
    const element = $("notice");
    if (!message) {
      element.hidden = true;
      element.textContent = "";
      return;
    }
    element.textContent = message;
    element.hidden = false;
  }

  function normalizeError(error) {
    return String(error?.message || error || "").replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^Error:\s*/i, "");
  }

  function renderSteps() {
    const steps = activeSteps();
    const list = $("step-list");
    list.replaceChildren();
    steps.forEach((step, index) => {
      const li = document.createElement("li");
      li.className = index === stepIndex ? "active" : index < stepIndex ? "done" : "";
      li.innerHTML = `<span class="num"><span>${index + 1}</span></span><span>${escapeHtml(step.label)}</span>`;
      list.append(li);
    });
  }

  function setActions({ back = false, next = false, nextLabel = "ادامه", install = false, finish = false, close = false }) {
    $("btn-back").hidden = !back;
    $("btn-back").disabled = busy || stepIndex === 0;
    $("btn-next").hidden = !next;
    $("btn-next").textContent = nextLabel;
    $("btn-next").disabled = busy;
    $("btn-install").hidden = !install;
    $("btn-install").disabled = busy;
    $("btn-finish").hidden = !finish;
    $("btn-finish").disabled = busy;
    $("btn-finish").textContent = close ? "بستن" : "پایان";
  }

  function renderMode() {
    const options = [
      ["full", "سرور + عامل میزبان (کامل)", "PostgreSQL، API، پرتال، سرویس‌ها و NetPlus Manager؛ برای میزبانی که هم سرور است و هم به پرتال متصل می‌شود."],
      ["server", "فقط سرور", "PostgreSQL، API، پرتال، سرویس‌ها و NetPlus Manager روی این رایانه؛ بدون عامل میزبان."],
      ["hostagent", "فقط عامل میزبان", "NetPlus Manager و عامل میزبان برای اتصال این رایانه به یک سرور NetPlus موجود."],
    ];
    return `
      <h1>چه چیزی نصب شود؟</h1>
      <p class="lede">همه‌ی حالت‌ها از همین نصب‌کننده استفاده می‌کنند و NetPlus Manager در هر سه حالت نصب می‌شود.</p>
      <div class="block">
        <div class="options" role="radiogroup" aria-label="نوع نصب">
          ${options
            .map(
              ([value, title, desc]) => `
            <label class="option ${config.mode === value ? "selected" : ""}">
              <input type="radio" name="mode" value="${value}" ${config.mode === value ? "checked" : ""} />
              <span><strong>${escapeHtml(title)}</strong><span>${escapeHtml(desc)}</span></span>
            </label>`,
            )
            .join("")}
        </div>
      </div>
      <div class="block">
        <h2>مسیر نصب</h2>
        <p class="hint">داده‌های پایگاه‌داده، کلیدها و تنظیمات در مسیر داده جداگانه نگه داشته می‌شوند تا ارتقا یا نصب دوباره آن‌ها را از بین نبرد.</p>
        <div class="grid-2">
          <div class="field">
            <label for="install-dir">پوشه‌ی نصب</label>
            <div class="field-row">
              <input id="install-dir" dir="ltr" value="${escapeHtml(config.installDir)}" />
              <button type="button" class="browse-btn" data-browse="install-dir" data-browse-kind="directory" data-browse-title="انتخاب پوشه‌ی نصب">انتخاب…</button>
            </div>
          </div>
          <div class="field">
            <label for="data-dir">پوشه‌ی داده‌ها</label>
            <div class="field-row">
              <input id="data-dir" dir="ltr" value="${escapeHtml(config.dataDir)}" />
              <button type="button" class="browse-btn" data-browse="data-dir" data-browse-kind="directory" data-browse-title="انتخاب پوشه‌ی داده‌ها">انتخاب…</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function renderNetwork() {
    const modes = [
      ["loopback", "فقط همین رایانه (HTTP روی 127.0.0.1)", "ساده‌ترین حالت ارزیابی؛ فقط از همین رایانه در دسترس است."],
      ["lan-https", "شبکه‌ی محلی با HTTPS (Caddy)", "دسترسی از رایانه‌های دیگر با گواهی محلی یا گواهی سازمانی."],
      ["lan-http", "شبکه‌ی محلی با HTTP (ناامن، فقط آزمایشگاه)", "برای شبکه‌ی مورد اعتماد؛ هرگز روی اینترنت عمومی قرار ندهید."],
    ];
    const lan = config.networkMode !== "loopback";
    const https = config.networkMode === "lan-https";
    return `
      <h1>شبکه و پورت‌ها</h1>
      <p class="lede">حالت دسترسی پرتال و پورت‌های سرویس را مشخص کنید. سرویس‌ها فقط روی پورت‌های انتخاب‌شده گوش می‌دهند.</p>
      <div class="block">
        <div class="options" role="radiogroup" aria-label="حالت شبکه">
          ${modes
            .map(
              ([value, title, desc]) => `
            <label class="option ${config.networkMode === value ? "selected" : ""}">
              <input type="radio" name="networkMode" value="${value}" ${config.networkMode === value ? "checked" : ""} />
              <span><strong>${escapeHtml(title)}</strong><span>${escapeHtml(desc)}</span></span>
            </label>`,
            )
            .join("")}
        </div>
      </div>
      <div class="block">
        <div class="grid-2">
          <div class="field ${lan ? "" : "dim"}">
            <label for="public-host">نام میزبان یا IP عمومی</label>
            <input id="public-host" dir="ltr" value="${escapeHtml(config.publicHost)}" ${lan ? "" : "disabled"} />
            <span class="hint">${
              config.networkMode === "lan-https"
                ? "برای گواهی خودامضا می‌توانید نام رایانه یا IP شبکه را وارد کنید."
                : "در حالت محلی مقدار localhost استفاده می‌شود."
            }</span>
          </div>
          <div class="field">
            <label for="http-port">پورت HTTP / API</label>
            <input id="http-port" dir="ltr" type="number" min="1" max="65535" value="${config.httpPort}" />
          </div>
          <div class="field">
            <label for="db-port">پورت PostgreSQL داخلی</label>
            <input id="db-port" dir="ltr" type="number" min="1" max="65535" value="${config.databasePort}" />
          </div>
          <div class="field ${https ? "" : "dim"}">
            <label for="tls-port">پورت HTTPS</label>
            <input id="tls-port" dir="ltr" type="number" min="1" max="65535" value="${config.tlsPort}" ${https ? "" : "disabled"} />
          </div>
          <div class="field ${https ? "" : "dim"}">
            <label for="cert-file">مسیر گواهی PEM (اختیاری)</label>
            <div class="field-row">
              <input id="cert-file" dir="ltr" value="${escapeHtml(config.certFile)}" placeholder="خالی = گواهی داخلی Caddy" ${https ? "" : "disabled"} />
              <button type="button" class="browse-btn" data-browse="cert-file" data-browse-kind="file" data-browse-title="انتخاب فایل گواهی PEM" ${https ? "" : "disabled"}>انتخاب…</button>
            </div>
          </div>
          <div class="field ${https ? "" : "dim"}">
            <label for="key-file">مسیر کلید خصوصی PEM (اختیاری)</label>
            <div class="field-row">
              <input id="key-file" dir="ltr" value="${escapeHtml(config.keyFile)}" placeholder="خالی = گواهی داخلی Caddy" ${https ? "" : "disabled"} />
              <button type="button" class="browse-btn" data-browse="key-file" data-browse-kind="file" data-browse-title="انتخاب فایل کلید خصوصی PEM" ${https ? "" : "disabled"}>انتخاب…</button>
            </div>
          </div>
        </div>
        <div class="options" style="margin-top: 14px">
          <label class="check"><input id="start-service" type="checkbox" ${config.startService ? "checked" : ""} /> سرویس‌ها همین حالا اجرا شوند (در راه‌اندازی مجدد خودکار شروع می‌شوند)</label>
          <label class="check ${https ? "" : "dim"}"><input id="trust-ca" type="checkbox" ${config.trustLocalCa ? "checked" : ""} ${https ? "" : "disabled"} /> گواهی محلی Caddy در مخزن این رایانه مورد اعتماد قرار گیرد</label>
        </div>
        ${
          config.networkMode === "lan-http"
            ? `<p class="warn-note">حالت HTTP شبکه‌ی محلی برای آزمایشLab است؛ رمز عبور و داده‌ها روی شبکه رمزنگاری نمی‌شوند. در محیط واقعی HTTPS را انتخاب کنید.</p>`
            : ""
        }
      </div>`;
  }

  function renderAdmin() {
    return `
      <h1>حساب مدیر اولیه</h1>
      <p class="lede">این حساب فقط وقتی ساخته می‌شود که پایگاه‌داده هنوز کاربری نداشته باشد. رمز عبور فقط برای ساخت اولیه استفاده می‌شود و در فایل تنظیمات ذخیره نمی‌شود.</p>
      <div class="block">
        <div class="grid-2">
          <div class="field">
            <label for="admin-username">نام کاربری مدیر</label>
            <input id="admin-username" dir="ltr" autocomplete="off" maxlength="20" value="${escapeHtml(config.adminUsername)}" placeholder="admin" />
            <span class="hint">۳ تا ۲۰ نویسهٔ لاتین (حروف، رقم، نقطه، خط تیره یا زیرخط). ورود به پرتال با همین نام کاربری است.</span>
          </div>
          <div class="field"></div>
          <div class="field">
            <label for="admin-password">رمز عبور مدیر</label>
            <input id="admin-password" dir="ltr" type="password" autocomplete="new-password" maxlength="256" value="${escapeHtml(config.adminPassword)}" />
            <span class="hint">حداقل ۱۲ نویسه و شامل حرف بزرگ، حرف کوچک و رقم.</span>
          </div>
          <div class="field">
            <label for="admin-password-confirm">تکرار رمز عبور</label>
            <input id="admin-password-confirm" dir="ltr" type="password" autocomplete="new-password" maxlength="256" value="${escapeHtml(config.adminPasswordConfirm)}" />
          </div>
        </div>
      </div>`;
  }

  function summaryRows() {
    const rows = [
      ["نوع نصب", config.mode === "full" ? "سرور + عامل میزبان" : config.mode === "server" ? "فقط سرور" : "فقط عامل میزبان"],
      ["پوشه‌ی نصب", config.installDir],
      ["پوشه‌ی داده", config.dataDir],
    ];
    if (config.mode !== "hostagent") {
      rows.push(
        [
          "حالت شبکه",
          config.networkMode === "loopback"
            ? "فقط همین رایانه (HTTP روی 127.0.0.1)"
            : config.networkMode === "lan-https"
              ? `شبکه‌ی محلی HTTPS — ${config.publicHost}:${config.tlsPort}`
              : `شبکه‌ی محلی HTTP ناامن — ${config.publicHost}:${config.httpPort}`,
        ],
        ["پورت API", String(config.httpPort)],
        ["پورت PostgreSQL", String(config.databasePort)],
        ["حساب مدیر", config.adminUsername ? `@${config.adminUsername}` : "—"],
        ["اجرای سرویس‌ها", config.startService ? "بله" : "خیر (فقط نصب)"],
      );
    }
    return rows;
  }

  function renderReview() {
    const finished = Boolean(result?.ok);
    return `
      <h1>${finished ? "نصب کامل شد" : "آماده برای نصب"}</h1>
      <p class="lede">${
        finished
          ? "فایل‌ها، سرویس‌ها و پایگاه‌داده طبق انتخاب‌های شما راه‌اندازی شدند."
          : "خلاصه‌ی انتخاب‌ها را بررسی کنید. با «شروع نصب» فایل‌ها روی این رایانه کپی و سرویس‌ها راه‌اندازی می‌شوند."
      }</p>
      <div class="block">
        <dl class="summary">
          ${summaryRows()
            .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd dir="auto">${escapeHtml(value)}</dd></div>`)
            .join("")}
        </dl>
        ${
          config.mode !== "hostagent"
            ? `<p class="warn-note">این نصب‌کننده بدون امضای دیجیتال است. رمز اولیه فقط در حافظه‌ی همین پنجره استفاده می‌شود و پس از پایان پاک می‌شود.</p>`
            : ""
        }
      </div>
      ${
        busy || progressLines.length
          ? `<div class="progress-wrap">
              <div class="progress-bar" aria-hidden="true"><div></div></div>
              <div class="log" id="install-log" role="log" aria-label="گزارش نصب">${escapeHtml(progressLines.slice(-80).join("\n"))}</div>
            </div>`
          : ""
      }
      ${
        result
          ? `<div class="result ${result.ok ? "" : "error"}" role="status">
              <strong>${result.ok ? "نصب با موفقیت انجام شد" : "نصب ناموفق بود"}</strong>
              <p>${escapeHtml(result.ok ? result.message || "می‌توانید NetPlus Manager را باز کنید." : result.message || "")}</p>
            </div>`
          : ""
      }`;
  }

  function render() {
    const step = currentStep();
    $("notice").hidden = true;
    renderSteps();
    if (step.key === "mode") $("page").innerHTML = renderMode();
    else if (step.key === "network") $("page").innerHTML = renderNetwork();
    else if (step.key === "admin") $("page").innerHTML = renderAdmin();
    else $("page").innerHTML = renderReview();

    if (step.key === "review") {
      if (result?.ok) {
        setActions({ finish: true, close: true });
      } else if (busy) {
        setActions({});
      } else if (result && !result.ok) {
        setActions({ back: true, next: true, nextLabel: "تلاش دوباره" });
      } else {
        setActions({ back: true, install: true });
      }
    } else {
      setActions({ back: stepIndex > 0, next: true });
    }
    bindInputs();
  }

  function readInputs() {
    const page = $("page");
    if (currentStep().key === "mode") {
      const selected = page.querySelector('input[name="mode"]:checked');
      if (selected) config.mode = selected.value;
      config.installDir = page.querySelector("#install-dir")?.value.trim() || "";
      config.dataDir = page.querySelector("#data-dir")?.value.trim() || "";
    } else if (currentStep().key === "network") {
      const selected = page.querySelector('input[name="networkMode"]:checked');
      if (selected) config.networkMode = selected.value;
      config.publicHost = page.querySelector("#public-host")?.value.trim() || "localhost";
      config.httpPort = Number(page.querySelector("#http-port")?.value || 0);
      config.databasePort = Number(page.querySelector("#db-port")?.value || 0);
      config.tlsPort = Number(page.querySelector("#tls-port")?.value || 0);
      config.certFile = page.querySelector("#cert-file")?.value.trim() || "";
      config.keyFile = page.querySelector("#key-file")?.value.trim() || "";
      config.startService = Boolean(page.querySelector("#start-service")?.checked);
      config.trustLocalCa = Boolean(page.querySelector("#trust-ca")?.checked);
    } else if (currentStep().key === "admin") {
      config.adminUsername = page.querySelector("#admin-username")?.value.trim() || "";
      config.adminPassword = page.querySelector("#admin-password")?.value || "";
      config.adminPasswordConfirm = page.querySelector("#admin-password-confirm")?.value || "";
    }
  }

  function bindInputs() {
    const page = $("page");
    page.querySelectorAll('input[name="mode"], input[name="networkMode"]').forEach((input) => {
      input.addEventListener("change", () => {
        readInputs();
        render();
      });
    });
    page.querySelectorAll("input").forEach((input) => {
      input.addEventListener("input", () => {
        if (input.type !== "radio") readInputs();
      });
    });
    page.querySelectorAll("[data-browse]").forEach((button) => {
      button.addEventListener("click", async () => {
        if (button.disabled || busy) return;
        const input = page.querySelector(`#${button.dataset.browse}`);
        if (!input) return;
        try {
          const result = await api.browsePath({
            kind: button.dataset.browseKind || "directory",
            title: button.dataset.browseTitle || "انتخاب مسیر",
            defaultPath: input.value.trim(),
          });
          if (result?.ok && result.path) {
            input.value = result.path;
            readInputs();
            notify("");
          }
        } catch (error) {
          notify(normalizeError(error));
        }
      });
    });
  }

  function validateStep() {
    const step = currentStep().key;
    readInputs();
    if (step === "mode") {
      if (!/^[A-Za-z]:\\/.test(config.installDir)) return "مسیر نصب باید یک مسیر مطلق ویندوز باشد (مثلاً C:\\Program Files\\NetPlus)";
      if (!/^[A-Za-z]:\\/.test(config.dataDir)) return "مسیر داده باید یک مسیر مطلق ویندوز باشد";
    } else if (step === "network") {
      if (![config.httpPort, config.databasePort, config.tlsPort].every((p) => Number.isInteger(p) && p >= 1 && p <= 65535)) {
        return "پورت‌ها باید عددی بین ۱ تا ۶۵۵۳۵ باشند";
      }
      if (config.networkMode !== "loopback" && (!config.publicHost || /[\s/\\:]/.test(config.publicHost) || config.publicHost.includes("://"))) {
        return "نام میزبان یا IP معتبر وارد کنید (بدون http:// و بدون پورت)";
      }
      if (config.networkMode === "lan-https" && config.databasePort === config.tlsPort) return "پورت پایگاه‌داده نباید با پورت HTTPS برابر باشد";
      if (config.networkMode !== "lan-https" && config.databasePort === config.httpPort) return "پورت پایگاه‌داده نباید با پورت API برابر باشد";
      if (Boolean(config.certFile) !== Boolean(config.keyFile)) return "گواهی و کلید خصوصی باید با هم وارد شوند";
    } else if (step === "admin") {
      if (!/^[A-Za-z0-9._-]{3,20}$/.test(config.adminUsername)) return "نام کاربری مدیر باید ۳ تا ۲۰ نویسهٔ لاتین باشد";
      if (config.adminPassword.length < 12) return "رمز عبور مدیر باید حداقل ۱۲ نویسه باشد";
      if (!/[a-z]/.test(config.adminPassword) || !/[A-Z]/.test(config.adminPassword) || !/\d/.test(config.adminPassword)) {
        return "رمز عبور مدیر باید حرف بزرگ، حرف کوچک و رقم داشته باشد";
      }
      if (config.adminPassword !== config.adminPasswordConfirm) return "رمز عبور و تکرار آن یکسان نیستند";
    }
    return null;
  }

  async function next() {
    const error = validateStep();
    if (error) {
      notify(error);
      return;
    }
    notify("");
    if (currentStep().key === "review" && result && !result.ok) {
      result = null;
      progressLines = [];
      render();
      return;
    }
    stepIndex = Math.min(stepIndex + 1, activeSteps().length - 1);
    render();
  }

  async function startInstall() {
    const error = validateStep();
    if (error) {
      notify(error);
      return;
    }
    notify("");
    busy = true;
    result = null;
    progressLines = [];
    render();
    const payload = {
      mode: config.mode,
      installDir: config.installDir,
      dataDir: config.dataDir,
      networkMode: config.networkMode,
      publicHost: config.publicHost,
      httpPort: config.httpPort,
      databasePort: config.databasePort,
      tlsPort: config.tlsPort,
      certFile: config.certFile,
      keyFile: config.keyFile,
      trustLocalCa: config.trustLocalCa,
      startService: config.startService,
      adminUsername: config.adminUsername,
      adminPassword: config.adminPassword,
      adminPasswordConfirm: config.adminPasswordConfirm,
    };
    try {
      const response = await api.startInstall(payload);
      // Clear the initial password from the renderer as soon as the install ends.
      config.adminPassword = "";
      config.adminPasswordConfirm = "";
      result = { ok: true, ...response };
    } catch (err) {
      result = { ok: false, message: normalizeError(err) };
    } finally {
      busy = false;
      render();
      if (result?.ok) {
        const log = $("install-log");
        if (log) log.scrollTop = log.scrollHeight;
      }
    }
  }

  async function boot() {
    try {
      state = await api.getState();
      $("app-version").textContent = `${state.version}`;
      $("admin-state").textContent = state.admin ? "دسترسی Administrator فعال است." : "دسترسی Administrator فعال نیست؛ برنامه باید با دسترسی مدیر اجرا شود.";
      $("admin-state").className = state.admin ? "muted" : "muted bad";
      if (!state.payloadAvailable) {
        notify("فایل‌های نصب (payload) در این بسته پیدا نشد؛ این پنجره فقط برای پیش‌نمایش است.");
      }
    } catch (error) {
      notify(normalizeError(error));
    }
    unsubscribe = api.onProgress(({ line }) => {
      progressLines.push(String(line));
      if (progressLines.length > 400) progressLines = progressLines.slice(-300);
      const log = $("install-log");
      if (log) {
        log.textContent = progressLines.slice(-80).join("\n");
        log.scrollTop = log.scrollHeight;
      }
    });
    render();
  }

  $("btn-next").addEventListener("click", () => void next());
  $("btn-back").addEventListener("click", () => {
    if (busy) return;
    if (stepIndex > 0) stepIndex -= 1;
    render();
  });
  $("btn-install").addEventListener("click", () => void startInstall());
  $("btn-finish").addEventListener("click", async () => {
    if (result?.ok) {
      try {
        await api.openManager(config.installDir);
      } catch (error) {
        notify(normalizeError(error));
      }
      // Opening Manager is a convenience; the Finish button on success closes the installer.
      await api.close();
    } else {
      await api.close();
    }
  });
  $("win-min").addEventListener("click", () => void api.minimize());
  $("win-close").addEventListener("click", () => void api.close());
  window.addEventListener("beforeunload", () => {
    if (typeof unsubscribe === "function") unsubscribe();
  });

  void boot();
})();
