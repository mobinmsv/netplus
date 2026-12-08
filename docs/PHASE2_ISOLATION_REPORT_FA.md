# گزارش جداسازی ویندوز — Phase 2 (۲۰۲۶-۱۲-۰۹)

**وضعیت:** شواهد AppContainer/Job Object روی همین هاست واقعی جمع‌آوری شد.
این گزارش **ادعای ایزوله‌سازی کامل OS** نیست. HOST-009/ENF-004/ENF-006 باز هستند.

## ۱. شواهد اجرایی

| تست | نتیجه | فرمان |
|---|---:|---|
| AppContainer adapter + adversarial probe | **۵/۵ passed** | `pnpm exec vitest run --config vitest.windows.config.ts tests/windows/appcontainer.test.ts` |
| Windows isolation primitives | **۶/۶ passed** | `pnpm exec vitest run --config vitest.windows.config.ts tests/windows/isolation.test.ts` |

پروب واقعی نشان داد:

- هویت داخل AppContainer: `isAppContainer=true`، SID مخصوص AppContainer.
- یکپارچگی: **Low** (`S-1-16-4096`).
- امتیازها: فقط `SeChangeNotifyPrivilege`.
- نوشتن داخل پوشهٔ مجاز session: موفق.
- خواندن/نوشتن بیرون از پوشه: **denied** (`UnauthorizedAccessException`).
- خواندن/نوشتن HKCU و HKLM (از جمله SAM): **denied**.
- Service Control Manager و clipboard: **denied**.
- `CreateDesktop`: **denied**.
- Junction از داخل پوشهٔ مجاز به parent محافظت‌شده: **denied**.
- Network در یکی از probeها: timeout/denied؛ در probe دیگر `not-configured`.
- `OpenInputDesktop`: **allowed** (یک شکاف باقی‌مانده).
- ارسال پیام به shell window: `sent=False` (denied/1400).
- Child process: در probe اول spawn موفق شد؛ **Job Object** سقف تعداد فرزندان است، نه AppContainer. این دقیقاً همان نکته‌ای است که نباید AppContainer را «ایزوله‌سازی کامل» نامید.

## ۲. هر مکانیزم واقعاً چه چیزی را محافظت می‌کند؟

| مکانیزم | محافظت واقعی | چیزی که ثابت نمی‌کند |
|---|---|---|
| AppContainer | توکن محدود، یکپارچگی Low، دسترسی فایل/رجیستری/SCM/clipboard/desktop محدود | جداسازی desktop/پوسته، جلوگیری از فرزند، OpenInputDesktop، RDS multi-user |
| Job Object | سقف/پاک‌سازی درخت فرآیند و kill-on-close | مرز امنیتی نیست؛ فرآیندهای خارج از job را کنترل نمی‌کند |
| AppLocker | فقط سیاست path-rule در VM آزمایشی؛ اجرای allow/deny واقعی | WDAC، publisher/hash، توزیع production، exemption مدیر، rollback بدون reboot |
| WDAC | **پیاده‌سازی نشده** | هیچ ادعایی |
| NTFS ACL | پوشهٔ session و cross-user lab | Open/Save dialog، same-user escape، TOCTOU junction |
| RDS/VM | دو سشن RDS در VM ارزیابی (grace) | CAL، broker، production licensing، per-user worker، VM-per-app |

## ۳. یافته‌های باز (blockers)

- **S2.1:** فقط `worker-protocol` خالص (context/HMAC/framing، ۵/۵) پیاده شده؛ WTS token، named pipe DACL، service/worker و multi-user اجرا نشده.
- **S2.2:** AppContainer/Job روی interactive desktop؛ WDAC ندارد؛ AppLocker فقط lab؛ OpenInputDesktop مجاز است؛ فرزند با Job محدود می‌شود.
- **S2.3:** credential vault/Windows local account provisioning پیاده نشده.
- **S2.4:** MSI فعلی `NotSigned` و artifact قدیمی/32-bit است؛ clean-VM install/upgrade/repair/uninstall اجرا نشده.
- **S2.5:** Windows 11 client تست شده؛ agent روی Windows Server/RDS اجرا نشده؛ CAL/licensing بیرونی.
- **S2.6:** disposable clean VM در دسترس نیست؛ VM ارزیابی و محدودیت RAM/دیسک/snapshot مانع است.

## ۴. حکم

**Phase 2 acceptance gate: NOT PASSED.** فقط لایهٔ protocol و شواهد AppContainer/Job
قابل‌اثبات است. هیچ ادعای service/worker، WDAC، multi-user یا clean-VM وجود ندارد.
