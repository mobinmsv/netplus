# گزارش Phase 2 — Windows Execution & Isolation (۲۰۲۶-۱۲-۰۹)

**حکم نهایی: Phase 2 acceptance gate = NOT PASSED.**
Phase 1 نیز کامل نیست. در این پاس فقط کارهای مستقل و قابل‌اثبات انجام شد:
پایهٔ امن IPC، شواهد واقعی AppContainer/Job، و ثبت صریح blockerها. هیچ سرویس
Session-0 یا worker واقعی نصفه‌کاره ساخته نشد.

## ۱. راستی‌آزمایی Phase 1 (قبل از Phase 2)

| تسک | وضعیت واقعی | شاهد |
|---|---|---|
| S1.1 H.264 raw/hardware | **IN_PROGRESS** — انتخاب encoder، benchmark، fallback به libx264 و keyframe-on-reconnect پیاده شد؛ **raw-frame و NVENC/QSV/AMF runtime تست نشده** | `scripts/bench/h264-encoders.ts`، `tests/unit/h264-encoder.test.ts` ۷/۷، `session.keyframe` integration |
| S1.2 File transfer hardening | **IN_PROGRESS** — admin metadata-only browser، ۱۱ integration، adversarial filename/path/size/resume/cancel؛ per-org quota/shared spool/AV کامل نیست | `tests/integration/file-transfer.test.ts` ۱۱/۱۱ |
| S1.3 Clipboard HTML/image | **DEFERRED** — فقط text + CF_HDROP | `docs/KNOWN_LIMITATIONS.md` |
| S1.4 Real RDP/guacd/RDS | **BLOCKED** — fake-guacd ۶۴ passed، live probe skipped؛ Docker daemon خاموش، RDS لایسنس‌شده نیست | تست‌های `rdp-gateway*` |
| S1.5 Single-host HA | **DEFERRED** — registry/AgentHub تک‌فرآیندی | — |
| S1.6 SAML/OIDC | **IN_PROGRESS** — OIDC/LDAP ۶۵ passed؛ SAML و real IdP نیست | `oidc.test.ts`, `directory-auth.test.ts` |
| S1.7 Mobile/QR | **PARTIAL** — ۳/۳ simulated؛ دستگاه فیزیکی تست نشده | `tests/e2e/mobile-qr.spec.ts` |
| S1.8 Accessibility | **IN_PROGRESS** — axe ۱۵ route و session/mobile سبز؛ screen reader فیزیکی نیست | `tests/e2e/accessibility.spec.ts` |
| S1.9 Compatibility | **PARTIAL** — Chrome/Windows 11؛ Edge/Firefox/Server تست نشده | `docs/COMPATIBILITY_MATRIX.md` |
| S1.10 Electron parity | **PARTIAL** — source E2E قبلی ۳/۳؛ این پاس gated skip؛ parity ناقص | `tests/e2e/electron.spec.ts` |

**Phase 1 gate: NOT PASSED.** بنابراین Phase 2 از نظر ترتیب برنامه نیز
پیش‌نیاز کامل ندارد؛ فقط کارهای مستقل Phase 2 انجام شد.

## ۲. S2.1 — Session 0 service + per-user worker

- **IN_PROGRESS (foundation only).**
- `apps/host-agent/src/worker-protocol.ts` اضافه شد: context validation،
  HMAC-SHA256 handshake وابسته به role/PID/Windows session/SID، و framing
  length-prefixed با سقف ۱MiB.
- `tests/unit/worker-protocol.test.ts` → **۵/۵ passed** (tamper، role/PID/SID،
  split/coalesced/oversized frames).
- **پیاده نشده:** WTS token/CreateProcessAsUser، named pipe DACL/peer PID،
  `service.ts`/`worker.ts`، crash backoff، logoff/reboot، routing.
- دلیل: native WTS/IPC refactor و clean VM لازم است؛ نصفه‌کاره کردن سرویس
  امن‌تر نیست.

## ۳. S2.2 — AppContainer/WDAC/AppLocker

- **IN_PROGRESS — شواهد واقعی AppContainer/Job، بدون ادعای ایزوله‌سازی کامل.**
- AppContainer adversarial suite: **۵/۵ passed**.
- Windows isolation primitives: **۶/۶ passed**.
- واقعیت‌ها: Low integrity، فقط SeChangeNotify؛ خارج از session read/write
  denied؛ registry read/write denied؛ SCM/clipboard/CreateDesktop denied؛
  junction denied؛ **OpenInputDesktop allowed**؛ child-process فقط با Job
  محدود می‌شود، نه AppContainer.
- **AppLocker:** فقط path-rule در VM ارزیابی؛ production distribution/WDAC
  ندارد. **WDAC: پیاده‌سازی نشده.**
- گزارش کامل: `docs/PHASE2_ISOLATION_REPORT_FA.md`.

## ۴. S2.3 — Windows local accounts / credential vault

- **BLOCKED/DEFERRED.**
- هیچ account provisioning، DPAPI vault، launch-as-user، rotation یا offboarding
  در محصول وجود ندارد. تست‌های cross-user فقط OS-level lab هستند.
- برای پیاده‌سازی: native token/account adapter + DPAPI + clean VM.

## ۵. S2.4 — MSI و service lifecycle

- **BLOCKED.**
- MSI فعلی `installer/windows/NetPlus-Host-Agent-x64.msi`:
  **NotSigned**، تاریخ 2026-12-03، اندازهٔ 53,249,806 (artifact قدیمی/32-bit).
- lifecycle قبلی روی یک هاست واقعی/VM ارزیابی انجام شده، اما fresh/upgrade/
  repair/uninstall روی clean VM با payload فعلی و امضاشده اجرا نشده.
- نصب/حذف سرویس روی این هاست بدون مجوز صریح انجام نشد.

## ۶. S2.5 — Windows Server/RDS compatibility

- **PARTIAL.**
- Windows 11 client: VERIFIED (agent، capture، H.264/JPEG، input).
- Windows Server 2022 Eval + RDS: فقط OS/RDS lab (دو سشن در grace)؛ **NetPlus
  agent روی Server اجرا نشده**.
- Windows 10/Server 2019/2025: NOT TESTED/BLOCKED (media/licence).
- CAL/RDS licensing دور زده نشده و ادعای multi-user production نیست.

## ۷. S2.6 — Clean VM acceptance

- **BLOCKED.**
- VM ارزیابی موجود است اما disposable clean VM، RAM/disk کافی و مجوز
  snapshot-reset برای این acceptance وجود ندارد. هیچ نتیجهٔ clean-VM ساخته نشد.

## ۸. شواهد و commitها

- Worker protocol: `apps/host-agent/src/worker-protocol.ts`, `tests/unit/worker-protocol.test.ts` (۵/۵).
- AppContainer: ۵/۵؛ isolation: ۶/۶.
- RDP scaffold: ۶۴ passed + ۱ live skipped.
- OIDC/LDAP: ۶۵ passed.
- Full suite: **۷۶۹ passed + ۲ skipped / ۹۴ فایل** (شامل ۵ تست worker-protocol و کلید keyframe).
- گزارش‌ها: `docs/WORKER_IPC.md`, `docs/PHASE2_ISOLATION_REPORT_FA.md`,
  `docs/COMPATIBILITY_MATRIX.md`.
- Commitهای این پاس پس از اجرای full suite ثبت می‌شوند.

## ۹. حکم و قدم بعدی

- **Phase 2 acceptance gate: NOT PASSED.**
- قدم بعدی برای S2.1: native WTS/IPC adapter + service/worker + clean-VM
  two-user acceptance.
- S2.3/S2.4/S2.6 نیاز به Windows account/token adapter، clean VM و signing
  دارند. S2.2 باید WDAC/AppLocker production و OpenInputDesktop را ببندد.
- تا آن زمان هیچ ادعای service isolation، multi-user یا clean install وجود ندارد.
