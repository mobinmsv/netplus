# نت پلاس / NetPlus — RemoteAccess Enterprise

**طبقه‌بندی این ساخت: ALPHA / INTERNAL EVALUATION — امضانشده، نصب‌نشده روی ماشین تمیز، NOT STABLE**  
نسخه: `0.1.0-pre` · تاریخ: ۲۰۲۶-۱۲-۰۳ · منبع: commit `8753b6a`؛ بسته‌ی نهاییِ تمیز از commit `9779352`: `release/netplus-0.1.0-pre-977935288be5-20261202T231602Z` (۴۳ فایل، ۳۵۱٬۰۲۷٬۳۴۸ بایت، ۴۲/۴۲ checksum، امضانشده).

> این سند فقط چیزهایی را «انجام‌شده» می‌نامد که کد و/test/شاهد واقعی دارند. جداسازی کامل OS، WebRTC محصولی، RDP مرورگری، چاپ، صدا، SAML/LDAP، نصب تمیز و امضای کد هنوز کامل نیستند.

## ۱. آنچه در این اجرا اضافه شد

### هویت و امنیت
- **WebAuthn / Passkey** کامل: ثبت و ورود با attestation/assertion واقعی، challenge یک‌بارمصرف، counter comparison-and-set، CSRF، rate limit، حذف passkey، UI فارسی، migration `002_webauthn.sql`. تست: ۹ integration + ۵ config + E2E با Chromium CDP virtual authenticator. محدودیت: دستگاه فیزیکی/Windows Hello تست نشده و attestation trust policy ندارد.
- **OIDC SSO** عمومی: Authorization Code + PKCE، discovery/JWKS، state/nonce یک‌بارمصرف، رمزنگاری PKCE verifier، اعتبارسنجی issuer/audience/expiry/signature، auto-provision/link فقط با email تأییدشده، unlink با محافظت از آخرین روش ورود، migration `004_oidc.sql`. تست: ۱۰ integration با mock IdP واقعی loopback + ۷ config. SAML/LDAP/Entra claim mapping و IdP تجاری تست نشده.
- **Session recording** سیاستی: فریم‌های throttled فقط برای برنامه‌ای که `sessionRecording` دارد، ذخیره‌ی امن، retention، لیست/دانلود ادمین، audit. تست integration.
- **حذف شکاف‌های امنیتی قبلی:** policy مؤثر تخصیص در launch، WS token bound به auth session و بسته‌شدن socket پس از logout، clipboard host-bound، instance-limit تراکنشی، RBAC escalation guard، PATCH بدون reset پیش‌فرض‌ها، schedule در reconnect/sweeper، MFA lockout/TOTP race، scrypt N=32768، recovery code ۸۰ بیتی، CSP/no-store/source-map/CSV/ACL.

### جداسازی ویندوز (منبع + تست واقعی)
- `apps/host-agent/src/isolation.ts`: توکن محدود (`CreateRestrictedToken` با حذف Administrators)، Job Object (kill-on-close/ActiveProcess/Memory/UI)، private desktop (`CreateDesktopW`/`SetThreadDesktop`)، DACL محافظت‌شده با `SetNamedSecurityInfoW`، `CreateProcessAsUserW` suspended→Job→resume، بررسی مالکیت foreground.
- تولید و اعتبارسنجی سیاست AppLocker/WDAC و approved-executable hash؛ **اعمال machine-wide انجام نشده**.
- گیت fail-closed در API (`REQUIRE_APP_ISOLATION`، پیش‌فرض production=true) و agent؛Hello شامل health ساختاریافته.
- تست‌ها: ۲۹ + ۱۳ + ۳ unit و **۶/۶ Windows real**: token، Job، private desktop، DACL، child-process denial، process-tree cleanup.
- **شکاف باقی‌مانده:** AppContainer launch adapter پیاده نشده؛ private-desktop session worker برای capture/input تعاملی لازم است؛ ACL-only مرز فایل کامل نیست و production آن را رد می‌کند. این honest blocker است، نه ادعای isolation کامل.

### انتقال فایل
- آپلود/دانلود سرور-میانجی با `file_transfers`، بازبینی مجوز در زمان انتقال، تلاقی policy launch/current، سقف حجم/پسوند/دایرکتوری، spool streaming، SHA-256، توکن HMAC یک‌بارمصرف bound به transfer/session/host/direction/expiry، path confinement و symlink rejection در agent، UI فارسی، audit.
- تست: ۶ integration + ۱۲ unit + ۱ real Windows filesystem. **Drive redirection/malware scan نیست.**

### نصب‌کننده‌ها
- `installer/windows/NetPlus-Server-Setup-x64.exe` — 65,555,862 بایت، SHA-256 `2d1a279b75553de9d1de00e93cda4538f23c4e911e19f06f4b6960b59f496ea0`، Inno Setup 7.1.1.
- `installer/windows/NetPlus-Host-Agent-x64.msi` — 53,249,806 بایت، SHA-256 `379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db`، WiX 5.0.2.
- هر دو **NotSigned / BUILD_ONLY**. Server: wizard، Node portable، API/web، Caddy، WinSW، migration/seed، service، shortcut، repair/uninstall. Host MSI: WinSW service، enrollment post-install.
- تست‌شده: build، MSI administrative extraction (8,273 فایل)، dry-run migration/config، BUILDONLY per-user install/uninstall. **تست‌نشده:** نصب با elevation/سرویس، HTTPS login، clean VM، upgrade/rollback، PostgreSQL (پیش‌نیاز است و bundle نشده).
- Docker package: `release/NetPlus-Docker-Deployment.zip` — BUILD_ONLY؛ Docker daemon در این هاست اجرا نشد.

### حمل‌ونقل
- **WebRTC POC واقعی:** Node 22 + `@roamhq/wrtc` 0.10 ↔ Chromium؛ ICE/STUN/DTLS/UDP، VP8 track، data channel، reconnect. اندازه‌گیری 640×360@15: **13.5 fps، 769 kbps، p50/p95 = 44/79ms**؛ 720p روی این CPU p50 ~1s. **محصول نیست:** agent encoder/RTP bridge، TURN/TLS، auth binding و media security پیاده نشده؛ `WebRtcTransport.start()` صراحتاً `webrtc_not_integrated` می‌دهد.
- **RDP dependency:** FreeRDP 3.34.2 Windows build + process-isolated adapter با stdin password، blocked args، no argv leak. **Browser RDP gateway/RDS acceptance انجام نشده؛ build-only.**

### آزمایشگاه ویندوز و REA
- ISO رسمی Windows Server 2022 Evaluation دانلود و تأیید شد: 5,044,094,976 بایت، SHA-256 `3E4FA6D8…25325`.
- VM `NP-LAB-BASE` ساخته شد: Gen2، 2 vCPU، 3GB dynamic، 50GB VHDX، DVD-first، **Off**. Windows نصب/بوت نشده؛ RAM آزاد ۱.۹–۲.۴GB کمتر از حد ۲.۵GB و disk marginal است.
- REA MCP تعمیر شد (direct node، 207 tools). تحلیل static سه bootstrapper با portable providers و Evidence ID؛ Ghidra 12.1.4 + JDK21 نصب/checksum شد اما managed PE را رد می‌کند. **TSplus runtime analysis هنوز BLOCKED** (VM بوت نشده).

## ۲. تست‌ها و شواهد

- `pnpm test`: **174 passed + 1 skipped، 29 files** در اجرای ۰۱:۴۲–۰۱:۵۱.
- Playwright: portal ۱، accessibility/axe ۵+۱ skip (۱۴-route sweep جدا پاس)، Electron ۱، WebAuthn virtual authenticator ۱.
- Windows real: isolation ۶/۶، file-transfer filesystem ۱/۱، Mode A/B host smoke پاس.
- `pnpm typecheck`: API/web/host-agent پاس. Web build پاس.
- `pnpm audit --prod`: **۰ advisory / ۱۸۳ وابستگی production** در این نقطه؛ برنامه‌ی CVE مستمر و pentest مستقل نداریم.
- SBOM: CycloneDX 1.5، ۱۱۹ کامپوننت.

## ۳. ماتریس قابلیت‌ها

**۱۲۸ قابلیت ردیابی‌شده: ۲۰ VERIFIED، ۳۰ TESTED، ۳۳ IMPLEMENTED، ۱۲ IN_PROGRESS، ۲۹ BLOCKED، ۳ DISCOVERED، ۱ N/A. Verified/tested = 50/128 = ۳۹٫۱٪.** این عدد **پاریتی با TSplus نیست**؛ فقط پوشش tracked-scope با شاهد است. runtime TSplus اجرا نشده.

## ۴. زیرعامل‌های واقعی این اجرا

۹ invocation واقعی OpenCode (Session IDها در `.project-state/AGENT_EXECUTIONS.json` و `docs/MULTI_AGENT_EXECUTION_REPORT.md`): isolation، WebAuthn، installer، Windows lab، REA، WebRTC/RDP، file transfer، OIDC، Spec Kit. هیچ ادعای subagent بدون session ID ثبت نشده.

## ۵. موارد باز و خارجی

- AppContainer/per-desktop session worker و پذیرش adversarial isolation.
- RDP browser gateway و RDS host؛ WebRTC integration/TURN/security.
- چاپ از راه دور (driver/PDF pipeline)، صدا/میکروفون، multi-monitor، drive redirection.
- SAML/LDAP/AD/Entra و IdP تجاری؛ WebAuthn فیزیکی.
- کد ساین Authenticode، clean-VM install/upgrade/uninstall، PostgreSQL bundled، service account غیر SYSTEM.
- clean TSplus VM + runtime parity/benchmark؛ RDS CAL/ویندوز لایسنس.
- CVE مستمر، pentest مستقل، screen-reader/دستگاه فیزیکی.

## ۶. هشدار

این ساخت **ALPHA/INTERNAL** است. روی اینترنت عمومی، چند کاربر واقعی، یا داده‌ی حساس استفاده نکنید. TLS و reverse proxy معتبر، جداسازی OS تأییدشده، نصب تمیز و امضا را قبل از production لازم بدانید.
