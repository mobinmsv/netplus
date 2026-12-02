# نت پلاس / NetPlus — RemoteAccess Enterprise

**وضعیت: INCOMPLETE — BLOCKED**  
نسخه‌ی `0.1.0-pre` · تاریخ گزارش: ۲۰۲۶-۱۲-۰۲

نت پلاس یک پلتفرم مستقل دسترسی از مرورگر به دسکتاپ و برنامه‌های ویندوز است. این نسخه یک vertical slice واقعی دارد: ورود امن، انتشار برنامه، تخصیص کاربر/گروه، مجوزدهی deny-by-default در سمت سرور، بلیت اجرای امضاشده، عامل ویندوز واقعی، نمایش زنده‌ی پنجره‌ی برنامه در مرورگر و کنترل ماوس/صفحه‌کلید. با این حال، **محصول نهایی و کامل نیست** و بخش‌های مهمی (جداسازی سیستم‌عامل، RDP، WebRTC، چاپ، انتقال فایل، Electron، نصب‌کننده و پاریتی کامل با TSplus) مسدود یا ناتمام‌اند.

## آنچه واقعاً کار می‌کند

- کنترل‌پلین Fastify + PostgreSQL + مایگریشن/سیید.
- ورود رمز، scrypt، TOTP، کدهای بازیابی، قفل حساب، CSRF، ابطال فوری نشست.
- کاربران/گروه‌ها/نقش‌ها؛ دسترسی deny-by-default با اولویت deny.
- انتشار برنامه، تخصیص کاربر/گروه، زمان‌بندی، سقف نشست، سیاست محدودکننده، پیش‌نمایش دسترسی مؤثر.
- ثبت میزبان با Ed25519، handshake امضاشده، pinning، بلیت کوتاه‌عمر.
- بروکر نشست، انتخاب کم‌بارترین میزبان، ابطال نشست فعال، sweeper مهلت‌ها.
- عامل ویندوز واقعی: اجرای برنامه، Job Object، ضبط پنجره‌ی همان PID، ماوس/کیبورد، کلیپ‌بورد متنی، inventory، reconnect.
- پرتال فارسی RTL و مرکز مدیریت با کامپوننت‌های واقعی VibeFarsi، تم Lapis/روشن، PWA.
- نمایش زنده‌ی Character Map واقعی در Chrome + ورودی واقعی (شواهد در `docs/evidence/`).

## آنچه کامل نیست (به‌صراحت)

جداسازی OS-level برنامه/فایل/دسکتاپ (بحرانی) · RDP compatibility · WebRTC · چاپ از راه دور · انتقال فایل/درایو/USB · صدا/میکروفون/چند مانیتور · AD/LDAP/Entra/SAML/OIDC/WebAuthn · IP/geo/trusted device/EDR/Firewall · Electron client/admin · نصب‌کننده/سرویس ویندوز/به‌روزرسانی امضاشده · farm sync/gateway failover · TSplus runtime parity و benchmark مقایسه‌ای.

## اعداد

- ۴۴ تست خودکار موفق (۲۷ unit، ۱۷ integration با PostgreSQL واقعی) + ۱ تست E2E مرورگر Chrome.
- ۱۲۷ قابلیت ردیابی‌شده: ۲۰ VERIFIED، ۲۷ TESTED، ۳۳ IMPLEMENTED، ۷ IN_PROGRESS، ۳۵ BLOCKED، ۴ DISCOVERED، ۱ N/A.
- **۳۷٫۰٪** = درصد قابلیت‌های ردیابی‌شده‌ای که evidence معتبر دارند؛ **این عدد «پاریتی با TSplus» نیست.**
- بنچمارک محلی WebSocket: ۱۵٫۳۵ FPS، ۶۶۹ KB/s، RTT p95 = 2.3ms؛ بدون مقایسه‌ی RDP/TSplus. **هیچ ادعای برتری عملکردی نمی‌شود.**
- مرجع: TSplus Remote Access 19.50.0.0 (docs v19) و Advanced Security 7.5.0.0؛ فقط bootstrapper امضاشده بررسی شد، trial اجرا نشد (بدون VM ایزوله).

## نصب سریع (توسعه)

```powershell
pnpm install
createdb -U postgres netplus
createdb -U postgres netplus_test
copy .env.example .env   # SESSION_SECRET و SEED_ADMIN_PASSWORD را عوض کنید
pnpm db:setup
pnpm dev                 # API:8080 + Web:5173
```
برای build production وب: `pnpm --filter @netplus/web build` و سپس اجرای API (SPA سرو می‌شود). برای میزبان ویندوز، در مرکز مدیریت → میزبان‌ها نشانه بسازید و عامل را با `--server/--token` اجرا کنید. جزئیات: `docs/INSTALLATION_GUIDE_FA.md`.

## مسیرهای مهم

| موضوع | فایل |
|---|---|
| وضعیت پروژه | `docs/PROJECT_STATUS.md` |
| معماری | `docs/ARCHITECTURE.md` |
| ماتریس قابلیت‌ها | `docs/FEATURE_MATRIX.md` |
| گزارش نهایی (این سند) | `docs/FINAL_REPORT_FA.md` |
| محدودیت‌ها | `docs/KNOWN_LIMITATIONS.md` |
| بلاکرها | `.project-state/BLOCKERS.md` |
| شواهد ویندوز | `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md` |
| امنیت | `docs/THREAT_MODEL.md`، `SECURITY_FINDINGS.md` |
| عملکرد | `docs/PERFORMANCE_REPORT.md` |
| Spec Kit | `specs/`، `.specify/memory/constitution.md` |

## هشدار امنیتی

این نسخه pre-release است. آن را روی اینترنت عمومی قرار ندهید. TLS را در reverse proxy معتبر انجام دهید، جداسازی OS-level را تا قبل از ادعای امنیت کامل، پیاده‌سازی و تست کنید و از انتشار Shell/Explorer برای کاربران محدود خودداری کنید. جزئیات: `docs/SECURITY_HARDENING_GUIDE.md`.
