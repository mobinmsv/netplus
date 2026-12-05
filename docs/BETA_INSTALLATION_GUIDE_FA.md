# NetPlus 0.1.0-beta.1 — راهنمای نصب و ارزیابی

> این سند برای بتای داخلی است. نصب‌کننده امضانشده است و باید فقط روی یک ماشین ارزیابی اختصاصی یا VM آزمایشی اجرا شود.

## ۱. محتویات بسته

```text
NetPlus-Beta-Setup-x64.exe
SHA256SUMS.txt
RELEASE_MANIFEST.json
SBOM.json
RELEASE_NOTES.md
BETA_QUICK_START_FA.md
BETA_INSTALLATION_GUIDE_FA.md
KNOWN_LIMITATIONS.md
INSTALLATION_TEST_REPORT.md
```

نصب‌کننده شامل این مؤلفه‌هاست:

| مؤلفه | نسخه | نقش |
|---|---|---|
| Node.js | 22.20.0 | اجرای API و عامل |
| PostgreSQL | 16.9 | پایگاه‌داده‌ی محلی |
| Caddy | 2.11.9 | HTTPS اختیاری شبکه‌ی خصوصی |
| WinSW | 2.14.2 | بسته‌بندی سرویس API/TLS |
| Visual C++ Redistributable | 2015–2022 x64 | وابستگی PostgreSQL |

## ۲. نصب تعاملی

1. فایل setup را با دسترسی Administrator اجرا کنید.
2. **Evaluation mode**:
   - `This computer only` → HTTP روی `127.0.0.1:8080`؛ ساده‌ترین حالت ارزیابی.
   - `Private LAN (HTTPS)` → HTTPS روی `8443` با Caddy؛ برای کلاینت‌های دیگر در شبکه‌ی خصوصی.
   - `Private LAN HTTP` → HTTP مستقیم روی IP ویندوز و پورت HTTP؛ فقط برای شبکه‌ی آزمایشی مطمئن و بدون گواهی. ترافیک رمزنگاری نمی‌شود.
3. **Network**: پورت API و نام میزبان عمومی.
4. **Initial administrator**: ایمیل و رمز حداقل ۱۲ کاراکتری.
5. **Embedded PostgreSQL**: پورت پایگاه‌داده (پیش‌فرض `55432`).
6. **Private LAN HTTPS**: در حالت LAN، پورت TLS و گواهی اختیاری. برای نصب Silent می‌توانید در `[network]` مقدار `mode=lan-http` یا `lan=1`، `publicHost` و `tlsPort` را بدهید.
7. **Installation options**: شروع سرویس‌ها و اعتماد به CA داخلی Caddy.
8. نصب.

نصب‌کننده در پایان:

- پایگاه‌داده را با رمز تصادفی می‌سازد.
- migrationها را اعمال می‌کند.
- مدیر اولیه را می‌سازد.
- سرویس‌های `NetPlusPostgres`، `NetPlusAPI` و در حالت LAN `NetPlusTLS` را نصب می‌کند.
- سلامت API را بررسی می‌کند و فقط در صورت موفقیت، نصب را موفق اعلام می‌کند.

## ۳. نصب خودکار (SILENT)

برای تست یا استقرار داخلی، یک فایل INI با ACL محدود بسازید:

```ini
[admin]
email=admin@netplus.local
password=یک-رمز-تصادفی-حداقل-۱۲-کاراکتری

[network]
httpPort=18080
databasePort=55432
lan=0

[options]
trustLocalCa=0
startService=1
```

سپس:

```powershell
$setup = ".\NetPlus-Beta-Setup-x64.exe"
$ini = "C:\Temp\netplus-silent.ini"
Start-Process $setup -ArgumentList @(
  "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART",
  "/SILENTINI=$ini",
  "/DIR=C:\Program Files\NetPlus",
  "/LOG=C:\Temp\netplus-setup.log"
) -Wait
```

- رمز مدیر در command line قرار نمی‌گیرد؛ فقط مسیر INI.
- INI را بعد از نصب حذف کنید.
- نصب بی‌صدا بدون `/SILENTINI` عمداً رد می‌شود.
- برای حذف کامل داده‌ها: `/REMOVEDATA=1` در uninstaller.

## ۴. سرویس‌ها و مسیر داده

| سرویس | اجرا | توضیح |
|---|---|---|
| `NetPlusPostgres` | LocalSystem | PostgreSQL داخلی، فقط `127.0.0.1` |
| `NetPlusAPI` | LocalSystem | API، پورتال، WebSocket؛ وابسته به PostgreSQL |
| `NetPlusTLS` | LocalSystem | Caddy؛ فقط در حالت LAN |

داده‌ی پایدار:

```text
C:\ProgramData\NetPlus\
    database\               ← خوشه‌ی PostgreSQL و credentials محافظت‌شده
    keys\                   ← کلید Ed25519 کنترل‌کننده
    recordings\ transfers\  ← داده‌ی نشست
    logs\                   ← نصب، سرویس‌ها، PostgreSQL
    caddy-data\             ← CA/گواهی داخلی در حالت LAN
    backups\
```

`server/api/.env` شامل `SESSION_SECRET` و `DATABASE_URL` است و ACL آن به SYSTEM/Administrators محدود می‌شود.

## ۵. پس از نصب

1. `http://127.0.0.1:8080` (یا آدرس LAN) را باز کنید.
2. با حساب مدیر وارد شوید.
3. در **Hosts** یک enrollment token بسازید.
4. در **Admin > Hosts** توکن بسازید و فایل فعال‌سازی را یک‌بار اجرا کنید؛ پس از آن عامل در ورود بعدی خودکار اجرا می‌شود.
5. برنامه‌ها را در **Applications** منتشر و assign کنید.

### بررسی سلامت

```powershell
Get-Service NetPlusPostgres,NetPlusAPI,NetPlusTLS
Invoke-WebRequest http://127.0.0.1:8080/health
```

یا `NetPlus Diagnostics` از منوی Start.

### پشتیبان‌گیری

`NetPlus Service Manager` → `Backup`. خروجی در `C:\ProgramData\NetPlus\backups`.

## ۶. عیب‌یابی

| نشانه | بررسی |
|---|---|
| نصب می‌گوید failed | `C:\ProgramData\NetPlus\logs\install-*.log` و `NetPlusAPI.*.log` |
| API بالا نمی‌آید | `Get-Service NetPlusPostgres`؛ `postgres\bin\pg_isready.exe -h 127.0.0.1 -p 55432` |
| پورت اشغال است | پورت API/DB را در نصب عوض کنید یا سرویس متضاد را متوقف کنید |
| مرورگر گواهی را قبول نمی‌کند | CA داخلی Caddy را روی کلاینت نصب کنید؛ بررسی گواهی را غیرفعال نکنید |
| عامل online نمی‌شود | لاگ `%LOCALAPPDATA%\NetPlus\logs\agent-*.out.log` و آدرس/توکن |
| ارتقا/تعمیر | دوباره Setup را اجرا کنید؛ برای Repair از Start Menu > `Repair NetPlus` یا `/REPAIR=1` استفاده کنید. |
| برنامه اجرا نمی‌شود | assignment، وضعیت host، مسیر executable و لاگ عامل |

## ۷. محدودیت‌های پذیرش

این بتا روی ماشین توسعه تست شده است. موارد زیر هنوز به‌صورت مستقل پذیرش نشده‌اند:

- نصب روی VM کاملاً تمیز و پس از reboot
- upgrade/rollback از نسخه‌ی بتای قبلی
- امضای Authenticode
- استقرار چندکاربره/چندمیزبانه
- جداسازی کامل OS/AppContainer برای اجرای برنامه‌ها

جزئیات در `KNOWN_LIMITATIONS.md` و `INSTALLATION_TEST_REPORT.md`.
