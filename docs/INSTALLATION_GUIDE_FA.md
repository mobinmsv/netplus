# راهنمای نصب نت پلاس

> این نسخه pre-release است و نصب‌کننده‌ی امضاشده ندارد. تا تکمیل TLS، جداسازی سیستم‌عامل و سخت‌سازی، سرویس را روی اینترنت عمومی قرار ندهید.

## ۱. پیش‌نیازها
- ویندوز ۱۰/۱۱ یا ویندوز سرور برای میزبان؛ عامل اجرا مخصوص ویندوز است.
- Node.js 22+، pnpm 8+، Git.
- PostgreSQL 16+ با امکان ساخت پایگاه‌داده.
- مرورگر به‌روز (Chrome تست شده است).
- برای استقرار غیرلوکال: reverse proxy با گواهی TLS معتبر.
- برای چند کاربر مستقل ویندوز: RDS یا VM با مجوز رسمی مایکروسافت. هیچ دور زدن محدودیت یا لایسنس انجام نمی‌شود.

## ۲. دریافت و نصب وابستگی‌ها
```powershell
cd D:\Desktop\Codes\Projects\netplus
pnpm install
```

## ۳. پایگاه‌داده و تنظیمات
```powershell
createdb -U postgres netplus
createdb -U postgres netplus_test
copy .env.example .env
```
در `.env` مقدارهای زیر را تغییر دهید:
- `DATABASE_URL`
- `SESSION_SECRET` (حداقل ۳۲ بایت تصادفی؛ در production اجباری است)
- `PUBLIC_ORIGIN` (نشانی HTTPS پرتال)
- `CONTROL_KEY_DIR` (مسیر محافظت‌شده برای کلید امضای کنترل‌پلین)
- `SEED_ADMIN_USERNAME` و `SEED_ADMIN_PASSWORD` (رمز قوی و یکتا)

```powershell
pnpm db:setup
```
اگر رمز اولیه را تعیین نکنید، یک رمز تصادفی فقط یک بار چاپ می‌شود. در اولین ورود آن را تغییر دهید.

## ۴. اجرا
حالت توسعه:
```powershell
pnpm dev
```
سپس `http://localhost:5173`.

حالت شبیه‌production با build وب:
```powershell
pnpm --filter @netplus/web build
pnpm --filter @netplus/api exec tsx src/index.ts
```
سپس `http://127.0.0.1:8080`.

## ۵. ثبت میزبان ویندوز
1. با مدیر وارد شوید.
2. مرکز مدیریت → میزبان‌ها → افزودن میزبان → ساخت نشانه‌ی ثبت.
3. روی میزبان مجاز:
```powershell
pnpm --filter @netplus/host-agent start -- --server https://control.example.ir --token <TOKEN> --name "HOST-01" --config C:\ProgramData\NetPlus\agent.json
```
کلید خصوصی Ed25519 روی میزبان می‌ماند. HTTP غیرلوکال به‌طور پیش‌فرض رد می‌شود؛ برای آزمایشگاه خصوصی می‌توان از `--allow-http` استفاده کرد، اما هرگز روی اینترنت عمومی.

## ۶. انتشار و تخصیص برنامه
1. مرکز مدیریت → برنامه‌ها → برنامه‌ی جدید.
2. مسیر .exe واقعی، آرگومان ثابت، پوشه‌ی کاری و میزبان را تعیین کنید.
3. سیاست‌ها را تنظیم کنید (کلیپ‌بورد/فایل/چاپ پیش‌فرض غیرفعال).
4. ذخیره، سپس به کاربر یا گروه `allow` بدهید.
5. با کاربر وارد شوید و برنامه را اجرا کنید.

راهنماهای تکمیلی: `APPLICATION_PUBLISHING_GUIDE_FA.md`، `ACCESS_CONTROL_GUIDE_FA.md`.

## ۷. TLS و reverse proxy
- TLS را در IIS/nginx/Caddy/Apacheterminate کنید.
- مسیرهای `/` و `/ws/` را به `http://127.0.0.1:8080` هدایت کنید؛ WebSocket upgrade و timeout بلند را فعال کنید.
- HSTS، گواهی معتبر و ریدایرکت HTTPS را فعال کنید.
- `/metrics`، `/health` و مسیرهای مدیریتی را محدود کنید.
- پورت 3389، PostgreSQL و پورت Node را عمومی نکنید.

## ۸. اعتبارسنجی
```powershell
pnpm test
pnpm typecheck
pnpm --filter @netplus/web build
```
سپس سناریوی `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md` را روی میزبان مجاز خود اجرا کنید.

## ۹. حذف/پاک‌سازی (توسعه)
API و عامل را متوقف کنید، در صورت نیاز پایگاه‌داده‌ی توسعه را حذف کنید و `.data/` را پاک کنید. نصب‌کننده/حذف‌کننده‌ی امضاشده وجود ندارد.

## موارد موجود نیست
RDP/WebRTC، چاپ از راه دور/چاپگر مجازی، دسترسی مستقیم به درایو، جداسازی کامل برنامه در سطح سیستم‌عامل، سرویس/نصب‌کنندهٔ امضاشده، پذیرش واقعی AD/Entra/SAML و به‌روزرسانی امضاشده. انتقال فایل و OIDC/LDAP به‌صورت قطعه‌های آزمایشی وجود دارند. فهرست کامل: `KNOWN_LIMITATIONS.md`. **فایل `installer/windows/SHA256SUMS` در ۲۰۲۶-۱۲-۲۳ بازسازی شد و با بایت‌های نصب‌کننده‌های فعلی Beta/Server/MSI مطابقت دارد؛ اما پذیرش ماشین تمیز یا امضا نیست.**
