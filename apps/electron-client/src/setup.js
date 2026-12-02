const form = document.getElementById("form");
const server = document.getElementById("server");
const admin = document.getElementById("admin");
const status = document.getElementById("status");
const save = document.getElementById("save");

(async () => {
  try {
    const config = await window.netplus.getConfig();
    if (config.server) server.value = config.server;
    admin.checked = Boolean(config.admin);
  } catch {
    /* first run */
  }
})();

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  status.textContent = "";
  save.disabled = true;
  try {
    await window.netplus.saveConfig({ server: server.value.trim(), admin: admin.checked });
    status.style.color = "#57e08a";
    status.textContent = "ذخیره شد؛ در حال اتصال…";
    location.reload();
  } catch (error) {
    status.textContent = error?.message ? String(error.message) : "نشانی سرور معتبر نیست";
  } finally {
    save.disabled = false;
  }
});
