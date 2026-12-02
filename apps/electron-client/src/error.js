const params = new URLSearchParams(location.search);
const detail = document.getElementById("detail");
detail.textContent = `کد ${params.get("code") || "?"} — ${params.get("description") || "unknown error"}`;
