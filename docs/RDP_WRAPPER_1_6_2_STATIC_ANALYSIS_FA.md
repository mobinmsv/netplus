# گزارش تحلیل ایستا — نصب‌کنندهٔ RDP Wrapper Library 1.6.2

> گزارش مستقل از بدنهٔ پروژه. این سند فقط یافته‌های تحلیل ایستای فایل `app.msi` را ثبت می‌کند؛ هیچ‌یک از فایل‌ها اجرا یا نصب نشده‌اند.

## خلاصه

فایل `D:\Downloads\app.msi` یک نصب‌کنندهٔ MSI است که تنها یک فایل اجرایی در خود دارد: `RDPWInst.exe` (نسخهٔ 2.5.0.0). این برنامه تمام اجزای اصلی را از ریسورس‌های داخلی خودش خارج می‌کند:

- `rdpwrap.dll` (x86 و x64)
- `rdpclip.exe` / `rfxvmt.dll` (نسخه‌های سیستمی مایکروسافت)
- `rdpwrap.ini` (فایل تنظیمات ۱۱۸ کیلوبایتی شامل آفست‌های پچ)

نام محصول در متادیتای MSI ثبت شده است: **«RDP Wrapper Library» نسخهٔ 1.6.2**، سازنده: `Stas'M Corp. and contributors`، تاریخ ساخت: 2017-12-27. فایل شامل مجوز Apache 2.0 و ارجاع‌های `github.com/stascorp/rdpwrap` و `stascorp.com` است.

- SHA-256 فایل MSI: `9899ffecf141ab4535ec702facbf2b4233903b428b862f3a87e635d09c6244de`
- SHA-256 فایل `RDPWInst.exe`: `ac92d4c6397eb4451095949ac485ef4ec38501d7bb6f475419529ae67e297753`

## روش بررسی و محدودیت‌ها

- **REA:** `open_binary` روی فایل MSI خطای `unsupported binary format` داد؛ بنابراین از ابزارهای قابل‌حمل REA روی فایل‌های استخراج‌شده استفاده شد:
  - `inspect_pe_resources` روی `RDPWInst.exe` — Evidence: `ev_0de88f495d312b5fa90c6577ba0e69f101d364a7c951aac1b1b1cfdf10446eb0` (۲۱ ریسورس: ۹ StringTable، `CONFIG`، `LICENSE`، چهار `RDPCLIP*`، `RDPW32/64`، `RFXVMT32/64`، Manifest نسخه)
  - `inspect_pe_resources` روی `RDPW64` — Evidence: `ev_651503d662bb1c9c7c878a3c92fc0a4a208353925dd4dd50da363a5311fdc8e6`
- **Windows Installer COM** (فقط خواندن): استخراج جدول‌های MSI.
- **Disassembly ایستا** با Capstone و استخراج رشته‌ها و Importها.
- هیچ‌کدام از فایل‌ها اجرا یا نصب نشدند. REA deep-provider (Ghidra/Hopper/IDA/Kuna) روی این هاست تنظیم نبود؛ تحلیل کد از روی disassembly محلی انجام شده است.

---

## ۱) خود MSI چه می‌کند؟

| مورد | مقدار |
|---|---|
| ساخته‌شده با | WiX Toolset 3.11.0.1701 |
| ProductCode | `{37EA5771-3352-4A52-9FAC-9297331DAEBD}` |
| UpgradeCode | `{6623F60C-E84F-41E7-A55B-F421165DEEB5}` |
| ProductName | `RDP Wrapper Library` |
| ProductVersion | `1.6.2` |
| امضای Authenticode | `NotSigned` |
| Propertyهای خاص | `MSIFASTINSTALL=1`، `DISABLEROLLBACK=1` |

MSI هیچ جدول `Registry`، `ServiceInstall`، `ServiceControl` یا `Shortcut` ندارد. کارهای آن:

1. ریختن فایل `RDPWInst.exe` (۱٬۴۶۰٬۲۲۴ بایت، PE32 x86، دارای Manifest با `requireAdministrator`) در مسیر:
   `%ProgramData%\Package Cache\{37EA5771-3352-4A52-9FAC-9297331DAEBD}\RDPWInst.exe`
2. ثبت خود در Windows Installer (ProductCode).
3. اجرای سه Custom Action از نوع EXE (Type 18):
   - نصب: `RDPWInst.exe -i -o` (حالت آنلاین)
   - حذف: `RDPWInst.exe -u`
   - ارتقا: `RDPWInst.exe -w`

بقیهٔ تغییرات سیستم توسط `RDPWInst.exe` انجام می‌شود.

---

## ۲) `RDPWInst.exe` چه چیزهایی را در ویندوز تغییر می‌دهد؟

### فایل‌ها

- **`rdpwrap.dll`** (از ریسورس `RDPW32` یا `RDPW64`، نسخهٔ فایل ۱.۵.۰.۰):
  - حالت پیش‌فرض: `%ProgramFiles%\RDP Wrapper\rdpwrap.dll`
  - با سوییچ `-s`: `%SystemRoot%\System32\rdpwrap.dll`
- **`rdpwrap.ini`** در همان پوشهٔ `rdpwrap.dll`:
  - اگر `-o` باشد، ابتدا از این نشانی با WinINet دانلود می‌شود:
    `https://raw.githubusercontent.com/stascorp/rdpwrap/master/res/rdpwrap.ini`
  - در صورت شکست دانلود، `CONFIG` داخلی (Updated=2017-12-27) نوشته می‌شود.
  - اگر `-o` نباشد و INI موجود باشد، تغییری نمی‌دهد.
- **فقط اگر فایل سیستمی از قبل وجود نداشته باشد** (شرط کد: `FileExists == false`):
  - روی Windows 6.0 (Vista/2008): `%SystemRoot%\System32\rdpclip.exe` از `RDPCLIP6032` (x86) یا `RDPCLIP6064` (x64)
  - روی Windows 6.1 (7/2008 R2): همان فایل از `RDPCLIP6132` (x86) یا `RDPCLIP6164` (x64)
  - روی Windows 10.0: `%SystemRoot%\System32\rfxvmt.dll` از `RFXVMT32` یا `RFXVMT64`
- در زمان اجرا `rdpwrap.dll` پیش‌فرض لاگ می‌نویسد: `\rdpwrap.txt` (روی ریشهٔ درایو سیستم، مثلاً `C:\rdpwrap.txt`).
- `LICENSE` فقط برای نمایش با `-l` است و روی دیسک نصب نمی‌شود.

### رجیستری (همه زیر `HKLM`)

| کلید / مقدار | تغییر هنگام نصب |
|---|---|
| `SYSTEM\CurrentControlSet\Services\TermService\Parameters\ServiceDll` | برابر مسیر `rdpwrap.dll` با نوع REG_EXPAND_SZ — به‌جای `termsrv.dll` |
| `SYSTEM\CurrentControlSet\Control\Terminal Server` → `fDenyTSConnections` | `0` (فعال‌کردن RDP) |
| `SYSTEM\CurrentControlSet\Control\Terminal Server\Licensing Core` → `EnableConcurrentSessions` | `1` |
| `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon` → `AllowMultipleTSSessions` | `1` |
| `SYSTEM\CurrentControlSet\Control\Terminal Server\AddIns\Clip Redirector` | `Name="RDPClip"`، `Type=3` |
| `...\AddIns\DND Redirector` | `Name="RDPDND"`، `Type=3` |
| `...\AddIns\Dynamic VC` | `Type=0xFFFFFFFF` |

قبل از نصب بررسی می‌کند `ImagePath` سرویس TermService همان `svchost.exe -k ...` باشد و `ServiceDll` فعلی یا `termsrv.dll` باشد یا خود `rdpwrap.dll`؛ در غیر این صورت با پیام «Another third-party TermService library is installed» متوقف می‌شود. اگر از قبل نصب شده باشد نیز پیام «already installed» داده و خارج می‌شود.

### سرویس و فایروال

- سرویس جدیدی نمی‌سازد؛ فقط **TermService** را متوقف/ترمینیت و دوباره استارت می‌کند تا `rdpwrap.dll` به‌جای `termsrv.dll` بارگذاری شود. در همین مسیر `SeDebugPrivilege` را در توکن خود فعال می‌کند و در صورت نیاز پروسهٔ svchost مربوط به TermService را با `TerminateProcess` می‌کشد.
- دستور فایروال را اجرا می‌کند:
  `netsh advfirewall firewall add rule name="Remote Desktop" dir=in protocol=tcp localport=3389 profile=any action=allow`

### سوییچ‌های خط فرمان (`RDPWInst.exe`)

| سوییچ | کار |
|---|---|
| `-l` | نمایش مجوز |
| `-i` | نصب |
| `-i -s` | نصب در System32 |
| `-i -o` | دانلود INI آنلاین |
| `-w` | به‌روزرسانی INI |
| `-u` | حذف |
| `-u -k` | حذف با نگه‌داشتن تنظیمات رجیستری/فایروال |
| `-r` | ری‌استارت اجباری TermService |

---

## ۳) `rdpwrap.dll` در زمان اجرا چه می‌کند؟

- توسط `svchost` سرویس TermService به‌جای `termsrv.dll` لود می‌شود؛ خروجی‌های `ServiceMain` و `SvchostPushServiceGlobals` را export می‌کند.
- `rdpwrap.ini` کنار خودش را می‌خواند، نسخهٔ `termsrv.dll` اصلی (`C:\Windows\System32\termsrv.dll`) را تشخیص می‌دهد و بخش هم‌نسخهٔ آن (مثلاً `[10.0.xxxxx.xxxx]`) را انتخاب می‌کند.
- **`termsrv.dll` روی دیسک را تغییر نمی‌دهد**؛ با `SuspendThread` نخ‌های پروسه را متوقف می‌کند و با `WriteProcessMemory` کد `termsrv.dll` را در حافظه پچ می‌کند (Importها: `WriteProcessMemory`، `ReadProcessMemory`، `SuspendThread/ResumeThread`، `CreateToolhelp32Snapshot`). هیچ API رجیستری یا شبکه‌ای در `RDPW64` import نشده است.
- پچ‌ها و هوک‌ها طبق INI:
  - `CSessionArbitrationHelper::IsSingleSessionPerUserEnabled` (محدودیت یک نشست به‌ازای هر کاربر)
  - `CDefPolicy::Query` (سیاست پیش‌فرض لایسنس)
  - `CEnforcementCore::GetInstanceOfTSLicense` (اعمال لایسنس / LocalOnly)
  - هوک `SLGetWindowsInformationDWORD` در `slc.dll` و `CSLQuery::Initialize`
  - بازنویسی مقادیر `[SLPolicy]` از قبیل `AllowMultipleSessions=1`، `AllowRemoteConnections=1`، `AllowAppServerMode=1`، `MaxUserSessions=0`، و `MaxSessions`های GUIDدار
- `rdpwrap.ini` داخلی شامل **۱۱۲ بخش نسخهٔ `termsrv.dll`** (از `6.0.6000.16386` تا `10.0.17063.1000`)، جدول `[PatchCodes]` با بایت‌های ماشین (مثل `CDefPolicy_Query_...`) و آفست‌های x86/x64 است.

---

## ۴) هنگام حذف (`-u`)

- `ServiceDll` را به `%SystemRoot%\System32\termsrv.dll` برمی‌گرداند (REG_EXPAND_SZ).
- TermService را متوقف می‌کند، `rdpwrap.ini` و `rdpwrap.dll` و پوشهٔ خالی را حذف می‌کند و سرویس را دوباره استارت می‌کند.
- مگر با `-u -k`: `fDenyTSConnections` را `1` می‌کند و قاعدهٔ فایروال `Remote Desktop` را با netsh حذف می‌کند.
- مقادیر `EnableConcurrentSessions`، `AllowMultipleTSSessions` و کلیدهای `AddIns` را پاک نمی‌کند (در مسیر کد حذف، تابع رجیستری با آرگومان ۰ فقط `fDenyTSConnections` را ست می‌کند و برمی‌گردد). فایل‌های `rdpclip.exe` / `rfxvmt.dll` و لاگ `C:\rdpwrap.txt` نیز باقی می‌مانند.
