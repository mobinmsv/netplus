# نت پلاس (NetPlus)

**نسخه‌ی پیش‌انتشار ناقص — هسته‌ی واقعی کار می‌کند، دامنه‌ی سازمانی مسدود/ناتمام است.** نسخه 0.1.0-pre · ۲۰۲۶-۱۲-۰۲.

نت پلاس یک پلتفرم مستقل دسترسی از مرورگر به دسکتاپ و برنامه‌های ویندوز است. کاربر از پرتال فارسی وارد می‌شود، فقط برنامه‌های تخصیص‌یافته را می‌بیند، برنامه را روی میزبان واقعی ویندوز اجرا می‌کند، تصویر زنده را در مرورگر می‌بیند و با ماوس/صفحه‌کلید کنترل می‌کند. مجوزدهی در سمت سرور و deny-by-default است، اجرا با بلیت امضاشده‌ی کوتاه‌عمر انجام می‌شود و نشست‌ها قابل ممیزی/ابطال‌اند.

این نسخه **جایگزین کامل TSplus نیست**: جداسازی OS-level، RDP، WebRTC، چاپ، انتقال فایل، صدا، فدراسیون هویت، نصب‌کننده و پاریتی runtime هنوز ناتمام/مسدود هستند. کلاینت Electron در ۲۳ دسامبر ۲۰۲۶ بازنشسته شد؛ پرتال مرورگر/PWA تنها مسیر کلاینت است.

![پنجره‌ی واقعی ویندوز در مرورگر](docs/evidence/windows-session-character-map.jpg)

## شروع سریع

```powershell
pnpm install
createdb -U postgres netplus
createdb -U postgres netplus_test
copy .env.example .env   # SESSION_SECRET و رمز اولیه را عوض کنید
pnpm db:setup
pnpm dev                 # API:8080 و Web:5173
```

## کارهای تأییدشده

- ۴۴ تست خودکار موفق (۲۷ unit، ۱۷ integration با PostgreSQL/HTTP/WS واقعی) + ۱ تست E2E مرورگر Chrome.
- ویندوز ۱۱ واقعی: اجرای Character Map، نمایش زنده در Chrome، ورودی ماوس/صفحه‌کلید، اجرای برنامه‌ی کاربر دوم، ابطال تخصیص و پایان نشست زنده.
- ثبت/هندشیک امضاشده‌ی میزبان، بلیت Ed25519، دسترسی deny-by-default، TOTP، CSRF، قفل حساب، audit، گزارش‌ها، metrics.
- بکاپ/ری‌استور آزمایشی تأیید شد.
- کامپوننت‌های واقعی VibeFarsi با provenance، RTL فارسی + LTR انگلیسی، تم Lapis/روشن، PWA.

## ناقص/مسدود

جداسازی برنامه/فایل/Shell در سطح سیستم‌عامل (بحرانی)، RDP، WebRTC، چاپ، انتقال فایل، صدا/میکروفون، multi-monitor، AD/Entra/SAML/OIDC/WebAuthn، IP/geo/EDR، نصب‌کننده/سرویس/به‌روزرسانی امضاشده، farm HA، پاریتی runtime و مقایسه‌ی عملکرد TSplus. کلاینت دسکتاپ بومی خارج از محدوده است (Electron بازنشسته شد). جزئیات: `docs/KNOWN_LIMITATIONS.md`.

## مستندات

- [`docs/FINAL_REPORT_FA.md`](docs/FINAL_REPORT_FA.md) / [`EN`](docs/FINAL_REPORT_EN.md)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md)
- [`docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`](docs/WINDOWS_ACCEPTANCE_EVIDENCE.md)
- [`docs/INSTALLATION_GUIDE_FA.md`](docs/INSTALLATION_GUIDE_FA.md)
- [`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md)
- [`AGENTS.md`](AGENTS.md) · [`specs/`](specs/) · [`.project-state/`](.project-state/)

## هشدار

این نسخه را عمومی منتشر نکنید. TLS/WSS را در reverse proxy معتبر انجام دهید، مسیرهای مدیریت/metrics را محدود کنید و تا تکمیل و تست جداسازی سیستم‌عامل، Shell/دسکتاپ را برای کاربران محدود منتشر نکنید. هیچ دور زدن لایسنس/محدودیت نشست ویندوز وجود ندارد.
