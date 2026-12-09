# گزارش نهایی فاز ۷ — انتشار پایدار (۲۰۲۶-۱۲-۰۹)

## ۱. وضعیت واقعی انتشار

**انتشار پایدار / عمومی انجام نشد.**
خروجی این فاز یک **نسخهٔ نامزد انتشار آزمایشی و امضانشده** است.
هیچ برچسب انتشار عمومی و هیچ tag ایجاد نمی‌شود. Gate B و Gate C هنوز
NOT PASSED هستند و دو یافتهٔ F-001 (Critical) و F-020 (High) باز و
release-blocking هستند.

## ۲. نسخه و کامیت

- محصول: NetPlus / نت پلاس، نسخهٔ `0.1.0` (پیش‌انتشار)
- مبنای سورس: کامیت تمیز `e359fd5` (`e359fd508eeeebf61e493f79bce65ced956b8783`)
- بستهٔ نامزد: `netplus-0.1.0-pre-e359fd508eee-20261209T002256Z-rc-2026-12-09`
  در `release/`؛ ۶۵ فایل، ۳۵۳٬۱۵۴٬۳۰۶ بایت، ۶۴ از ۶۴ checksum تأیید شد،
  SBOM با ۱۹۳ مؤلفه. جزئیات در `docs/RELEASE_ARTIFACTS.md` و
  `manifest.json` بسته ثبت شده است.
- امضا: تمام فایل‌های اجرایی ویندوز **NotSigned** هستند.

## ۳. قابلیت‌های تکمیل‌شده و تأییدشده

- ورود محلی، TOTP، کد بازیابی، CSRF، قفل حساب، لغو فوری نشست.
- مجوزدهی سمت سرور، نقش/گروه، deny پیش‌فرض و deny صریح.
- ثبت میزبان با Ed25519، بلیت امضاشده، اجرای واقعی برنامه در ویندوز،
  ضبط پنجره، ماوس/کیبورد، اتصال دوباره.
- انتقال WebSocket با JPEG و H.264/WebCodecs؛ H.264 فقط در بستر امن.
- انتخاب دستگاه صوتی ورودی/خروجی، پخش صدای میزبان، میکروفون به‌صورت
  پایشگر میزبان (نه دستگاه مجازی برنامه).
- انتقال فایل سمت سرور، پوشهٔ مشترک، ضبط اختیاری نشست.
- مشاهدهٔ نشست فقط با **رضایت صریح مالک**؛ ناظر تا تأیید هیچ فریمی نمی‌گیرد.
- برندینگ، دامنهٔ عمومی از طریق `PUBLIC_ORIGIN` و ویرایشگر نقش.
- OIDC عمومی و LDAP/AD simple bind با mock/fake؛ **نه** پذیرش واقعی.
- Defender/Firewall فقط به‌صورت read-only؛ هیچ protectionی خاموش نشد.
- ۸۰۱ آزمون موفق + ۳ ردشده / ۹۹ فایل؛ typecheck و build سبز.
- آزمون مرورگر: ۲۰ موفق + ۴ ردشده؛ آزمون کلید مرورگر مورد اعتماد: ۱ موفق.
- بار کوتاه کنترل‌پلین: ۱۹٬۴۵۶ درخواست، ۰ خطا، p95 ≈ ۶۴ms.
- بار طولانی ۲ دقیقه‌ای: ۵۹٬۵۹۴ درخواست، ۰ خطا، p95 ≈ ۴۷ms.
- پشتیبان رمزنگاری‌شدهٔ پایگاه داده + بازگردانی واقعی: تطابق کامل
  (۳ کاربر، ۹ برنامه، ۴۵۵ رویداد، ۲۱ مهاجرت).

## ۴. قابلیت‌های مسدود

- **F-001:** جداسازی سطح سیستم‌عامل وجود ندارد؛ capture فقط برنامه مرز
  امنیتی نیست.
- **F-020/F6-01:** step-up واقعی نیست؛ نشست تازه یا دزدیده‌شده می‌تواند
  وسیلهٔ ورود دائمی بسازد.
- **F-019:** با epoch نشست (مهاجرت ۰۲۳) اصلاح شد؛ نشست قدیمی در اولین درخواست رد و لغو می‌شود. آزمون: `tests/integration/session-epoch.test.ts` (۳ موفق). تأیید هم‌زمانی مستقل باقی است.
- امضای تولیدی: گواهی CA/HSM وجود ندارد.
- نصب/ارتقا/بازگشت روی ماشین تمیز: تست نشده؛ MSI ارسالی قدیمی/۳۲بیتی و
  امضانشده است.
- چند کاربرهٔ RDS با CAL و بار/soak نشست واقعی: مسدود.
- RDP واقعی، WebRTC/TURN روی WAN، drive redirection، چاپگر مجازی،
  دوربین واقعی برای برنامه و چند نمایشگر فیزیکی: مسدود.
- Entra/AD واقعی، group sync/SCIM، offboarding خودکار و SAML: مسدود.
- pentest مستقل بیرونی: انجام نشده.
- CI میزبان‌شده و اجرای زمان‌بندی‌شدهٔ supply-chain: مشاهده نشده.

## ۵. قابلیت‌های تعویق‌افتاده برای Parity 1.1

- RDS/CAL و نشست چندکاربرهٔ ویندوز
- farm/HA دو گرهی با lease/fencing و routing
- RDP مرورگری و کانال‌های چاپ/صدا/درایو
- WebRTC/TURN تولیدی و ماتریس مرورگرها
- drive redirection واقعی و چاپگر مجازی امضاشده
- EDR واقعی و firewall enforcement/scheduler
- group synchronization/SCIM و lifecycle کامل هویت
- signed drivers، signed client، و به‌روزرسانی امضاشده
- multi-display فیزیکی، دوربین سخت‌افزاری، دستگاه‌های فیزیکی

## ۶. آزمون‌ها و شواهد

| آزمون | نتیجه | شاهد |
|---|---|---|
| واحد/یکپارچه | ۸۰۱ موفق + ۳ ردشده / ۹۹ فایل، ۰ شکست (۴۹۱ ثانیه) | `.data/phase7-final2.log`؛ کپی در `docs/evidence/phase7-release-2026-12-09/full-test.log` |
| نوع‌ها و build | سبز | `pnpm typecheck`, `pnpm build` |
| E2E مرورگر | ۲۰ موفق + ۴ ردشده | `.data/phase7-e2e2.log` |
| کلید مرورگر | ۱ موفق | `.data/phase7-device-key.log` |
| بار ۳۰ثانیه | ۰ خطا، p95 64.1ms | `docs/evidence/phase7-release-2026-12-09/load-health.json` |
| soak ۱۲۰ثانیه | ۰ خطا، p95 46.8ms | `docs/evidence/phase7-release-2026-12-09/soak-health.json` |
| پشتیبان/بازگردانی | تطابق شمارش | `docs/evidence/phase7-release-2026-12-09/backup-restore.json` |
| امضای آزمایشی | timestamped، untrusted | `docs/evidence/phase7-release-2026-12-09/signing/` |
| audit/OSV/SBOM | ۰ high، ۰ critical، ۱ moderate؛ ۱۹۳ جزء | `docs/PHASE6_INTERNAL_SECURITY_REVIEW.md` |

## ۷. وضعیت امنیتی

- F-001 Critical و F-020 High باز هستند؛ F-019 با آزمون یکپارچه کاهش یافت.
- F-008 (pentest مستقل) و F-003 (TLS خارجی) باز/مسدود هستند.
- یک آسیب‌پذیری moderate در `i18next` از طریق file-manager وجود دارد؛
  precondition آن در NetPlus استفاده نمی‌شود، اما upgrade/replace لازم است.
- رضایت صریح shadowing، CSRF، cookie flags، محدودیت نرخ، مسیر فایل و
  اعتبارسنجی پیام‌ها تست شده‌اند.
- **هیچ ادعای امنیت تأییدشده یا GA وجود ندارد.**

## ۸. نصب و ارتقا

- نصب‌کننده‌ها و MSI فعلی `NotSigned` و از buildهای مختلف هستند.
- `installer/windows/SHA256SUMS` بازتولید شد و با سه فایل فعلی تطابق دارد،
  اما این فقط checksum است، نه پذیرش نصب.
- نصب/ارتقا/repair/uninstall/rollback روی clean VM انجام نشده است.
- Electron EXEها قدیمی (۲۰۲۶-۱۲-۰۲)، امضانشده و کهنه نسبت به HEAD هستند.

## ۹. محدودیت‌های شناخته‌شده

فهرست کامل: `docs/KNOWN_LIMITATIONS.md`. مهم‌ترین‌ها:

- جداسازی OS و multi-user واقعی وجود ندارد.
- step-up کامل نیست.
- RDP/WebRTC WAN/TURN/RDS/drive/چاپگر مجازی/دوربین واقعی/چند نمایشگر
  فیزیکی مسدود هستند.
- TLS و امضای تولیدی بیرونی هستند.
- pentest مستقل و CI میزبان‌شده انجام نشده‌اند.

## ۱۰. پیش‌نیازهای بیرونی

- گواهی code-signing معتبر + HSM/token و رویهٔ چرخش/انقضا
- Windows Server لایسنس‌شده + RDS CAL
- clean Windows VM برای ماتریس نصب/ارتقا/rollback
- pentest مستقل
- Entra test tenant و AD test domain
- TURN عمومی با TLS و IP عمومی
- درایورهای امضاشده برای چاپ/صدا/دوربین/درایو
- دستگاه‌های فیزیکی (دوربین، چند نمایشگر، گوشی، authenticator)

## ۱۱. موانع باقی‌ماندهٔ انتشار

1. F-001، F-020
2. امضای تولیدی
3. clean-VM lifecycle
4. RDS/CAL و بار نشست
5. pentest مستقل
6. Entra/AD واقعی
7. RDP/WAN TURN/drive/چاپگر مجازی
8. moderately vulnerable dependency
9. hosted CI/scheduled supply-chain run
10. بازبینی نهایی مستندات تاریخی

## ۱۲. اقدامات بعدی دقیق

1. F-020 را با `step_up_at`، UI تأیید مجدد و تست نشست federated ببندید.
2. F-001 را با worker/desktop/AppContainer/WDAC و تست نفوذ میزبان ببندید.
3. F-019 با session epoch و آزمون یکپارچه انجام شد؛ آزمون هم‌زمانی/نفوذ مستقل باقی است.
4. گواهی CA/HSM تهیه و pipeline امضا/زمان‌مهر را روی همهٔ فایل‌ها اجرا کنید.
5. clean Windows VM برای MSI/updater/rollback و Electron بسازید.
6. RDS/CAL و load/soak چندکاربره را اجرا کنید.
7. pentest مستقل و Entra/AD واقعی را انجام دهید.
8. dependency moderate را upgrade/replace کنید.
9. سپس `RELEASE_AUDIT_2026-12-09.md` را دوباره اجرا و فقط در صورت سبزبودن
   همهٔ معیارها tag/GA کنید.

**نتیجه: نسخهٔ نامزد امضانشده برای ارزیابی داخلی؛ GA و tag نه.**
