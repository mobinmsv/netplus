(() => {
  "use strict";

  const api = window.netplusManager;
  const servicesMeta = {
    NetPlusPostgres: "پایگاه‌داده PostgreSQL داخلی NetPlus",
    NetPlusAPI: "کنترل‌پنل، API و پرتال وب",
    NetPlusTLS: "پروکسی HTTPS (Caddy) در حالت امن",
    NetPlusHostAgent: "عامل میزبان در Session صفر (نصب قدیمی)",
  };
  const tabMeta = {
    services: ["سرویس‌ها", "وضعیت و کنترل سرویس‌های NetPlus روی این رایانه"],
    settings: ["تنظیمات سرور", "پورت‌ها، حالت HTTPS و نشانی عمومی پرتال"],
    admin: ["سوپرادمین", "تنظیم نام کاربری و رمز عبور حساب سوپرادمین"],
    agent: ["عامل میزبان", "اتصال این رایانه به NetPlus، اجرای خودکار و گزارش‌ها"],
    about: ["درباره", "اطلاعات نصب NetPlus Manager"],
  };

  const $ = (id) => document.getElementById(id);
  let currentTab = "services";
  let lastAgentEnrolled = null;
  let busy = false;
  let toastTimer = null;

  function formatError(error) {
    const message = error && typeof error.message === "string" ? error.message : String(error || "");
    return message.replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^Error:\s*/i, "");
  }

  function toast(message, tone = "") {
    const element = $("toast");
    if (!element) return;
    element.textContent = message;
    element.className = `toast${tone ? ` ${tone}` : ""}`;
    element.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      element.hidden = true;
    }, 4500);
  }

  function setMessage(id, text, tone = "") {
    const element = $(id);
    if (!element) return;
    element.textContent = text || "";
    element.className = `form-message${tone ? ` ${tone}` : ""}`;
  }

  function withBusy(button, callback, onError) {
    if (busy) return Promise.resolve();
    busy = true;
    const previous = button ? button.disabled : false;
    if (button) button.disabled = true;
    return Promise.resolve()
      .then(callback)
      .catch((error) => {
        if (onError) onError(error);
        else toast(formatError(error), "error");
      })
      .finally(() => {
        busy = false;
        if (button && button.isConnected) button.disabled = previous;
      });
  }

  function switchTab(tab) {
    if (!tabMeta[tab]) return;
    currentTab = tab;
    document.querySelectorAll(".nav-item").forEach((button) => {
      const active = button.dataset.tab === tab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    document.querySelectorAll(".panel").forEach((panel) => {
      const active = panel.id === `tab-${tab}`;
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    });
    $("page-title").textContent = tabMeta[tab][0];
    $("page-subtitle").textContent = tabMeta[tab][1];
    if (tab === "services") void refreshServices();
    else if (tab === "settings") void loadSettings();
    else if (tab === "admin") void loadAdmins();
    else if (tab === "agent") void refreshAgent();
    else if (tab === "about") void loadState();
  }

  function renderServices(data) {
    const list = $("service-list");
    list.replaceChildren();
    const services = Array.isArray(data.services) ? data.services : [];
    if (!services.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "سرویسی روی این رایانه پیدا نشد.";
      list.append(empty);
      return;
    }
    for (const service of services) {
      const card = document.createElement("article");
      card.className = "service-card";
      card.dataset.service = service.name;

      const top = document.createElement("div");
      top.className = "service-top";
      const name = document.createElement("span");
      name.className = "service-name";
      name.textContent = service.name;
      const pill = document.createElement("span");
      const stateClass = !service.exists ? "missing" : service.status === "Running" ? "running" : "stopped";
      pill.className = `pill ${stateClass}`;
      pill.textContent = !service.exists ? "نصب نشده" : service.status === "Running" ? "در حال اجرا" : service.status === "Stopped" ? "متوقف" : service.status || "نامشخص";
      top.append(name, pill);
      card.append(top);

      const desc = document.createElement("div");
      desc.className = "service-desc";
      desc.textContent = `${servicesMeta[service.name] || service.displayName || "سرویس NetPlus"}`;
      card.append(desc);

      const actions = document.createElement("div");
      actions.className = "service-actions";
      for (const [action, label, className] of [
        ["start", "Start", "btn secondary small"],
        ["stop", "Stop", "btn danger small"],
        ["restart", "Restart", "btn ghost small"],
      ]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = className;
        button.textContent = label;
        button.disabled = !service.exists;
        button.addEventListener("click", () => {
          withBusy(button, async () => {
            setMessage("services-message", `در حال ${label} کردن ${service.name}…`);
            const result = await api.serviceAction(service.name, action);
            renderServices(result);
            setMessage("services-message", `${service.name}: عملیات ${label} انجام شد.`, "ok");
            toast(`${service.name} با موفقیت ${label === "start" ? "اجرا" : label === "stop" ? "متوقف" : "راه‌اندازی مجدد"} شد.`, "ok");
          });
        });
        actions.append(button);
      }
      card.append(actions);
      list.append(card);
    }
  }

  async function refreshServices() {
    try {
      setMessage("services-message", "در حال خواندن وضعیت سرویس‌ها…");
      const data = await api.getServices();
      renderServices(data);
      const health = data.health;
      setMessage(
        "services-message",
        health && health.ok ? `سلامت API: HTTP ${health.status}` : health && health.detail ? `سلامت API: ${health.detail}` : "",
        health && health.ok ? "ok" : "",
      );
    } catch (error) {
      setMessage("services-message", formatError(error), "error");
    }
  }

  function fillInfoList(container, entries) {
    container.replaceChildren();
    const dl = document.createElement("dl");
    for (const [label, value] of entries) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value === undefined || value === null || value === "" ? "—" : String(value);
      dl.append(dt, dd);
    }
    container.append(dl);
  }

  async function loadSettings() {
    try {
      const data = await api.getSettings();
      const settings = data.settings || {};
      $("setting-public-host").value = settings.publicHost || "";
      $("setting-http-port").value = settings.httpPort || "";
      $("setting-tls-port").value = settings.tlsPort || "";
      $("setting-use-https").checked = Boolean(settings.useHttps);
      $("setting-lan-http").checked = Boolean(settings.lanHttp);
      const manifest = data.manifest || {};
      fillInfoList($("settings-info"), [
        ["نسخه", manifest.version || "—"],
        ["نشانی عمومی فعلی", manifest.publicOrigin || "—"],
        ["فعال (پورت HTTP)", manifest.httpPort || "—"],
        ["حالت HTTPS / پورت TLS", manifest.useHttps ? `فعال روی ${manifest.tlsPort || "—"}` : "غیرفعال"],
        ["پایگاه‌داده", `${manifest.databaseMode || "—"} (پورت ${manifest.databasePort || "—"})`],
        ["پوشه نصب", manifest.installDir || data.installRoot || "—"],
      ]);
      setMessage("settings-message", "");
    } catch (error) {
      setMessage("settings-message", formatError(error), "error");
    }
  }

  function saveSettings(event) {
    event.preventDefault();
    const publicHost = $("setting-public-host").value.trim();
    const httpPort = Number($("setting-http-port").value);
    const tlsPort = Number($("setting-tls-port").value);
    const useHttps = $("setting-use-https").checked;
    const lanHttp = $("setting-lan-http").checked;
    if (!publicHost || /[\s/\\]/.test(publicHost)) {
      setMessage("settings-message", "نشانی میزبان عمومی را بدون http:// و بدون فاصله وارد کنید.", "error");
      return;
    }
    if (!Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65535 || !Number.isInteger(tlsPort) || tlsPort < 1 || tlsPort > 65535) {
      setMessage("settings-message", "شماره‌ی پورت‌ها باید بین 1 تا 65535 باشد.", "error");
      return;
    }
    if (useHttps && lanHttp) {
      setMessage("settings-message", "حالت HTTPS و دسترسی LAN با HTTP هم‌زمان قابل فعال‌سازی نیستند.", "error");
      return;
    }
    withBusy(
      $("settings-save"),
      async () => {
        setMessage("settings-message", "در حال ذخیره و راه‌اندازی مجدد سرویس‌ها… (ممکن است یک تا دو دقیقه طول بکشد)");
        await api.applySettings({ publicHost, httpPort, tlsPort, useHttps, lanHttp });
        toast("تنظیمات ذخیره شد و سرویس‌ها راه‌اندازی مجدد شدند.", "ok");
        setMessage("settings-message", "تنظیمات با موفقیت اعمال شد.", "ok");
        await loadSettings();
        await refreshServices();
      },
      (error) => {
        setMessage("settings-message", formatError(error), "error");
        toast(formatError(error), "error");
      },
    );
  }

  let cachedAdmins = [];
  async function loadAdmins(keepSelection = false) {
    try {
      const data = await api.listSuperAdmins();
      const admins = Array.isArray(data.admins) ? data.admins : [];
      cachedAdmins = admins;
      const select = $("admin-user");
      const previous = keepSelection ? select.value : "";
      select.replaceChildren();
      for (const admin of admins) {
        const option = document.createElement("option");
        option.value = admin.id;
        option.textContent = `${admin.username}${admin.displayName ? ` (${admin.displayName})` : ""}${admin.orgName ? ` — ${admin.orgName}` : ""}${admin.status !== "active" ? ` [${admin.status}]` : ""}`;
        select.append(option);
      }
      const createOption = document.createElement("option");
      createOption.value = "__create__";
      createOption.textContent = admins.length ? "＋ ساخت حساب سوپرادمین جدید" : "＋ ساخت اولین حساب سوپرادمین";
      select.append(createOption);
      if (previous && [...select.options].some((option) => option.value === previous)) select.value = previous;
      else if (!admins.length) select.value = "__create__";
      applyAdminSelection(admins);
    } catch (error) {
      setMessage("admin-message", formatError(error), "error");
    }
  }

  function applyAdminSelection(admins) {
    const select = $("admin-user");
    if (select.value === "__create__") {
      $("admin-username").value = "";
      return;
    }
    const admin = (admins || []).find((item) => item.id === select.value);
    if (admin) {
      $("admin-username").value = admin.username || "";
    }
  }

  async function fetchAdminsForSelection() {
    const data = await api.listSuperAdmins();
    cachedAdmins = Array.isArray(data.admins) ? data.admins : [];
    return cachedAdmins;
  }

  function submitAdmin(event) {
    event.preventDefault();
    const create = $("admin-user").value === "__create__";
    const userId = create ? null : $("admin-user").value;
    const username = $("admin-username").value.trim();
    const password = $("admin-password").value;
    const confirm = $("admin-password-confirm").value;
    if (!username) {
      setMessage("admin-message", "نام کاربری را کامل وارد کنید.", "error");
      return;
    }
    if (password !== confirm) {
      setMessage("admin-message", "رمز عبور و تکرار آن یکسان نیستند.", "error");
      return;
    }
    if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      setMessage("admin-message", "رمز عبور باید حداقل ۱۲ نویسه و شامل حرف بزرگ، حرف کوچک و رقم باشد.", "error");
      return;
    }
    withBusy(
      $("admin-save"),
      async () => {
        setMessage("admin-message", "در حال ثبت تغییرات…");
        await api.resetSuperAdmin({ create, userId, username, password });
        $("admin-password").value = "";
        $("admin-password-confirm").value = "";
        toast(create ? "حساب سوپرادمین ساخته شد." : "حساب سوپرادمین به‌روزرسانی شد.", "ok");
        setMessage("admin-message", "تغییرات سوپرادمین ذخیره شد.", "ok");
        await loadAdmins(true);
      },
      (error) => {
        setMessage("admin-message", formatError(error), "error");
        toast(formatError(error), "error");
      },
    );
  }

  function renderAgent(status) {
    const enrolled = Boolean(status.enrolled);
    const running = Boolean(status.running);
    const pill = $("agent-pill");
    pill.className = `pill ${running ? "running" : enrolled ? "stopped" : "missing"}`;
    pill.textContent = running ? "در حال اجرا" : enrolled ? "متوقف" : "متصل نشده";
    $("agent-summary").textContent = running
      ? "عامل میزبان در این نشست ویندوز فعال است و به سرور متصل می‌شود."
      : enrolled
        ? "این رایانه ثبت شده ولی عامل در حال حاضر متوقف است."
        : "این رایانه هنوز به NetPlus متصل نشده است.";
    const entries = [
      ["وضعیت اتصال", enrolled ? `متصل به ${status.server || "سرور ثبت‌شده"}` : "متصل نشده"],
      ["نام نمایشی", status.name || "—"],
      ["شناسه‌ی پردازش", running && status.pid ? String(status.pid) : "—"],
      ["اجرای خودکار", status.autostart && status.autostart.enabled ? "فعال" : "غیرفعال"],
      ["اجرای خودکار (Scheduled Task)", status.autostart && status.autostart.task ? "ثبت شده" : "ثبت نشده"],
    ];
    const dl = $("agent-details");
    dl.replaceChildren();
    for (const [label, value] of entries) {
      const row = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      row.append(dt, dd);
      dl.append(row);
    }
    $("agent-autostart").checked = Boolean(status.autostart && status.autostart.enabled);
    $("agent-start-btn").disabled = !enrolled || running;
    $("agent-stop-btn").disabled = !running;
    $("agent-enroll-form").hidden = enrolled;
    $("agent-pairing").hidden = !(status.pairingUrl && !enrolled);
    $("agent-pairing-url").textContent = status.pairingUrl || "";
    $("agent-log-file").textContent = status.logFile || "";
    $("agent-log").textContent = status.logTail || "گزارشی موجود نیست.";
    if (lastAgentEnrolled === false && enrolled) {
      toast("اتصال این رایانه تأیید شد.", "ok");
    }
    lastAgentEnrolled = enrolled;
  }

  async function refreshAgent() {
    try {
      const status = await api.agentStatus();
      renderAgent(status);
      const dot = $("global-dot");
      const text = $("global-status");
      if (status.running) {
        dot.className = "status-dot ok";
        text.textContent = "عامل میزبان فعال است";
      } else if (status.autostart && status.autostart.task) {
        dot.className = "status-dot warn";
        text.textContent = "اجرای خودکار ثبت شده";
      } else {
        dot.className = "status-dot";
        text.textContent = status.enrolled ? "عامل متوقف است" : "عامل متصل نشده";
      }
    } catch (error) {
      $("agent-summary").textContent = formatError(error);
    }
  }

  function startAgent() {
    withBusy(
      $("agent-start-btn"),
      async () => {
        setMessage("agent-message", "در حال شروع عامل میزبان…");
        await api.agentStart();
        setMessage("agent-message", "عامل میزبان شروع شد.", "ok");
        await refreshAgent();
      },
      (error) => setMessage("agent-message", formatError(error), "error"),
    );
  }

  function stopAgent() {
    withBusy(
      $("agent-stop-btn"),
      async () => {
        setMessage("agent-message", "در حال توقف عامل میزبان…");
        await api.agentStop();
        setMessage("agent-message", "عامل میزبان متوقف شد.", "ok");
        await refreshAgent();
      },
      (error) => setMessage("agent-message", formatError(error), "error"),
    );
  }

  function pairAgent(event) {
    event.preventDefault();
    const serverUrl = $("agent-server").value.trim();
    const name = $("agent-name").value.trim();
    withBusy(
      $("agent-pair-btn"),
      async () => {
        setMessage("agent-enroll-message", "در حال شروع اتصال و ساخت درخواست تأیید…");
        await api.agentPair({ serverUrl, name });
        setMessage("agent-enroll-message", "درخواست ساخته شد؛ لینک تأیید را در مرورگر باز کنید.", "ok");
        await refreshAgent();
      },
      (error) => {
        setMessage("agent-enroll-message", formatError(error), "error");
        toast(formatError(error), "error");
      },
    );
  }

  function toggleAutostart(event) {
    const checkbox = event.currentTarget;
    const wanted = checkbox.checked;
    withBusy(
      checkbox,
      async () => {
        setMessage("agent-message", wanted ? "در حال ثبت اجرای خودکار در Scheduled Task…" : "در حال حذف اجرای خودکار…");
        await api.setAutostart(wanted);
        setMessage("agent-message", wanted ? "اجرای خودکار با دسترسی Administrator ثبت شد." : "اجرای خودکار غیرفعال شد.", "ok");
        await refreshAgent();
      },
      (error) => {
        checkbox.checked = !wanted;
        setMessage("agent-message", formatError(error), "error");
        toast(formatError(error), "error");
      },
    );
  }

  async function loadState() {
    try {
      const state = await api.getState();
      $("version-label").textContent = `NetPlus Manager ${state.appVersion || ""}`;
      const entries = [
        ["نسخه‌ی برنامه", state.appVersion || "—"],
        ["پوشه‌ی نصب", state.installRoot || "پیدا نشد"],
        ["وضعیت عامل", state.agent ? (state.agent.running ? "در حال اجرا" : state.agent.enrolled ? "متوقف" : "متصل نشده") : "—"],
        ["پوشه‌ی گزارش‌ها", state.agent ? state.agent.logsDir : "—"],
      ];
      fillInfoList($("about-info"), entries);
      if (state.agent) renderAgent(state.agent);
      const dot = $("global-dot");
      const text = $("global-status");
      if (state.agent && state.agent.running) {
        dot.className = "status-dot ok";
        text.textContent = "عامل میزبان فعال است";
      } else {
        dot.className = "status-dot";
        text.textContent = "NetPlus Manager آماده است";
      }
      return state;
    } catch (error) {
      toast(formatError(error), "error");
    }
  }

  async function boot() {
    if (!api) {
      document.body.textContent = "پل ارتباطی NetPlus Manager بارگذاری نشد.";
      return;
    }
    document.querySelectorAll(".nav-item").forEach((button) => {
      button.addEventListener("click", () => switchTab(button.dataset.tab));
    });
    $("refresh-btn").addEventListener("click", () => {
      if (currentTab === "services") void refreshServices();
      else if (currentTab === "settings") void loadSettings();
      else if (currentTab === "admin") void loadAdmins();
      else if (currentTab === "agent") void refreshAgent();
      else void loadState();
      void refreshAgent();
    });
    $("services-refresh").addEventListener("click", () => void refreshServices());
    $("settings-form").addEventListener("submit", saveSettings);
    $("admin-user").addEventListener("change", async () => {
      try {
        const admins = cachedAdmins.length ? cachedAdmins : await fetchAdminsForSelection();
        applyAdminSelection(admins);
      } catch (error) {
        setMessage("admin-message", formatError(error), "error");
      }
    });
    $("admin-form").addEventListener("submit", submitAdmin);
    $("agent-start-btn").addEventListener("click", startAgent);
    $("agent-stop-btn").addEventListener("click", stopAgent);
    $("agent-enroll-form").addEventListener("submit", pairAgent);
    $("agent-autostart").addEventListener("change", toggleAutostart);
    $("agent-logs-btn").addEventListener("click", () => {
      withBusy($("agent-logs-btn"), async () => {
        await api.openLogs();
      });
    });
    $("agent-open-pairing").addEventListener("click", () => {
      const url = $("agent-pairing-url").textContent.trim();
      if (url) withBusy($("agent-open-pairing"), () => api.openExternal(url));
    });

    await loadState();
    if (currentTab === "services") await refreshServices();
    await refreshAgent();
    const requestedTab = new URLSearchParams(window.location.search).get("tab");
    if (requestedTab && tabMeta[requestedTab]) switchTab(requestedTab);
    setInterval(() => {
      if (document.visibilityState === "visible") void refreshAgent();
    }, 2500);
  }

  window.addEventListener("DOMContentLoaded", () => {
    void boot();
  });
})();
