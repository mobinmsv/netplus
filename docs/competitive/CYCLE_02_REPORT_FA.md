# گزارش چرخهٔ ۰۲ — بهینه‌سازی H.264، RDP واقعی و معماری نشست

**وضعیت مأموریت:** `MISSION_ACTIVE` — برتری اثبات نشده است.
**شاخه:** `competitive/superiority-cycle-02`
**مبنا:** `243f54e`؛ RC2 دست‌نخورده باقی مانده است.

## ۱. یافته‌های واقعی H.264

ابزار `NETPLUS_FRAME_TRACE=1` اضافه شد و هر فریم در مراحل
loop/refresh/capture/push/output/send به‌صورت JSON ثبت می‌شود.

| مرحله (H.264، WGC، مسیر پیش‌فرض) | P50 | P95 |
|---|---:|---:|
| ورودی عامل → شروع capture | ۸۱.۲ms | ۲۲۰.۳ms |
| capture واقعی (WGC) | ۶.۵ms | ۱۳۶.۸ms |
| پایان capture → push به encoder | **۰.۲ms** | ۱۳.۴ms |
| push → خروجی encoder | **۵.۶ms** | ۶۳۵.۷ms |
| خروجی → ارسال | ۰.۴ms | ۱.۳ms |
| کل عامل (capture→send) | **۲۴.۳ms** | ۶۹۶.۴ms |
| کل end-to-end (ورودی→canvas) | ۳۹۷.۱ms | ۵۳۴.۵ms |

**ریشهٔ توقف‌های ۲۰۰–۶۰۰ms:** فراخوانی همگام `ffmpeg -encoders` در هر بار
ساخت/تغییر اندازهٔ encoder. با cache کردن probeها، `capture→push` از ~۲۳۴ms به
۰.۲ms و P95 کل از ۸۹۷/۱۲۹۱ms به ۵۳۴.۵ms رسید؛ تعداد خطاها ۶→۳.

**encoder:** حذف `threads=1` و نگه‌داشتن sliced-threads/zero-lookahead، اولین
access unit را به **۱۴۷.۹ms** رساند (۱۷ واحد، بدون خطا). حالت ۱۲۸۰×۸۰۰ که قبلاً
هیچ خروجی نمی‌داد اکنون کار می‌کند.

**مقایسه با JPEG:** JPEG P50 = ۱۰۴ms؛ H.264 P50 = ۳۸۵–۳۹۷ms. یعنی H.264 هنوز
برای تعامل روزمره کندتر است و نباید به‌زور پیش‌فرض شود.

**WGC در برابر composited:** WGC capture ≈۶.۵ms؛ composited ≈۸۰ms با نوسان
منبع (window/composited) و ناپایداری H.264. WGC پیش‌فرض می‌ماند. مقایسهٔ کامل
DDA/GPU انجام نشد.

**گلوگاه باقی‌مانده:** `input→captureStart` و توقف‌های شروع/تغییر اندازهٔ
encoder؛ نه شبکه (۵–۱۶ms) و نه decoder مرورگر (۱–۳ms). آزمایش بعدی باید
ورودی→paint برنامه و capture پیوسته را با یک workload حرکتی اندازه بگیرد.

## ۲. RDP واقعی

- guacd 1.3.0 رد شد: `cert-fingerprints`/`cert-tofu` ندارد.
- نسخهٔ ۱.۶.۰ اولین نسخهٔ سازگار است. در WSL بدون root ساخته شد
  (`~/.local/guacd-1.6.0`): RDP-only، FreeRDP 2.6.1.
- **probe واقعی guacd 1.6.0: ۱/۱ سبز**؛ هر دو پارامتر در
  `libguac-client-rdp.so` وجود دارند.
- **باگ مهم اصلاح شد:** NetPlus fingerprint را خام می‌فرستاد؛ FreeRDP انتظار
  `sha256:<HEX>` دارد. اکنون پیشوند اضافه می‌شود؛ ۱۸ آزمون پارامتر سبز.
- **هنوز BLOCKED:** هدف RDP واقعی (احراز هویت/رندر/ورودی/اتصال مجدد) وجود
  ندارد. `realGuacdAcceptance` و `productAvailable` صفر می‌مانند.

## ۳. F-001

طراحی و ماتریس تست S0/S1/S2/S3 ثبت شد؛ تصمیم: ابتدا private-desktop spike،
بعد service/worker. دسکتاپ خصوصی مرز امنیتی کامل نیست و
`OpenInputDesktop` باقی می‌ماند. **پیاده‌سازی انجام نشد؛ F-001 باز است.**

## ۴. TSplus

نصب‌کننده موجود و امضایش معتبر است؛ مانع، میزبان است: ۷.۹GB رم، فقط ۲ هستهٔ
فیزیکی، ۱GB آزاد. هیچ اندازه‌گیری TSplus انجام نشد؛ ستون TSplus خالی است.

## ۵. آزمون‌ها و شواهد

- آزمون کامل: **۸۲۱ موفق + ۳ ردشده / ۱۰۳ فایل، ۰ شکست** (۶۶۸ ثانیه).
  یک اجرای قبلی یک شکست flaky در `schedule-enforcement` («bad port») داشت که
  به‌تنهایی و در اجرای نهایی سبز شد؛ لاگ در
  `research/competitive/evidence/cycle02-full-test.log`.
- typecheck API و host-agent سبز؛ آزمون واقعی ffmpeg ۸/۸؛ guacd probe ۱/۱؛
  transport ۴۸/۴۸.
- شواهد: `research/competitive/evidence/E-002-*`، `E-003/`،
  `research/competitive/decisions/D-001..D-004`،
  `docs/competitive/EXPERIMENT_LEDGER.json`.

## ۶. کامیت‌ها

`86231d8` (fail-fast guacd), `cd5fcaa` (حذف صف ffmpeg/x264), `c3ed15d`,
`132dfdc` (اجرای تمیز/زمان‌بندی), `df4028e` (cache probe),
`ce353ba` (فرمت fingerprint), `5bf151d` (instrumentation), `6dc1d80`,
`120d1c6`, `f03b1ef` (ساخت guacd 1.6 و probe).

## ۷. موانع باقی‌مانده

1. هدف RDP واقعی/مجوز RDS/CAL.
2. F-001: private desktop + session worker + آزمون نفوذ.
3. TSplus: میزبان ۱۶GB/۴ هستهٔ فیزیکی و پذیرش trial توسط انسان.
4. H.264: ورودی→capture و توقف‌های resize؛ حذف encode دوبارهٔ JPEG→H.264.
5. امضای تولیدی، clean-VM، pentest مستقل.

## ۸. آزمایش‌های بعدی

1. workload حرکتی پیوسته + زمان‌بندی ورودی→paint→capture.
2. مسیر H.264 مستقیم از raw/WGC بدون JPEG intermediate.
3. S0 private-desktop go/no-go.
4. اتصال RDP واقعی به VM ارزیابی و ثبت acceptance.
5. هارنس ترتیبی TSplus روی میزبان کافی.
