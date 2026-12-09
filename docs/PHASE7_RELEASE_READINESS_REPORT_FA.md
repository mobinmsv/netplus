> **Historical audit: this is the 2026-12-07 parity-program Phase 7 (T0.1–T7.5) report, not the current Stable 1.0 Phase 7 signing/GA audit.** Current evidence: `docs/execution/PHASE_7_REPORT_FA.md`, `docs/RELEASE_AUDIT_2026-12-09.md`, `docs/execution/STABLE_RELEASE_LEDGER.json`, `docs/STABLE_RELEASE_CHECKLIST.md`. Its test/matrix/SBOM counts are superseded.

# گزارش نهایی آمادگی انتشار NetPlus — فاز ۷

**تاریخ:** ۲۰۲۶-۱۲-۰۷ (Asia/Tehran)  
**مبنای بررسی:** `HEAD 1466a7d` + تغییرات تأییدشدهٔ فاز ۷  
**دامنه:** T0.1 تا T7.5 و ۳۸ ردیف باز برنامهٔ `docs/PARITY_EXECUTION_PLAN_FA.md`  
**ماهیت:** ممیزی محلی/آزمایشگاهی؛ **نه** گواهی تولید، نه pentest مستقل و نه ادعای parity با TSplus.

## ۱. حکم اجرایی

**آمادهٔ انتشار پایدار نیست. وضعیت صادقانه: ALPHA / INTERNAL / PRE-RELEASE.**

- **Go برای آزمایشگاه و ارزیابی داخلی:** ساخت، تست خودکار، بستهٔ منبع، SBOM، backup/restore رمزنگاری‌شده، و کنترل‌های امنیتی پایه با شواهد قابل تکرار.
- **No-Go برای تولید/فروش:** جداسازی OS-level کامل وجود ندارد (F-001)؛ TLS و امضای Authenticode بیرونی‌اند؛ نصب‌کنندهٔ ارسالی MSI قدیمی/۳۲بیتی است؛ RDS/CAL و IdP/EDR واقعی و pentest مستقل نداریم؛ دو تست E2E پنجرهٔ RemoteApp همچنان قرمزند.
- **No-Go برای ادعای parity کامل:** ۳۸ ردیف برنامه هنوز ۱۲ BLOCKED، ۲۱ IN_PROGRESS و ۱ DISCOVERED دارند. `REF-014` و `REF-019` عمداً BLOCKED می‌مانند.

## ۲. روش و شواهد

| اقدام | نتیجه |
|---|---|
| بازتولید ماتریس | ۱۲۹ ردیف: **۲۰ VERIFIED / ۴۷ TESTED / ۲۷ IMPLEMENTED / ۲۱ IN_PROGRESS / ۱۲ BLOCKED / ۱ DISCOVERED / ۱ N/A**؛ ۵۱٫۹٪ verified-or-tested (پوشش شاهد، نه parity). ماتریس کامل: `docs/FEATURE_MATRIX.md` و JSON |
| تست کامل | `pnpm test` → **۷۲۶ passed + ۲ skipped / ۸۸ فایل / ۰ failed** |
| Typecheck | `pnpm -r typecheck` → سبز |
| Build | `pnpm --filter @netplus/web build` → سبز |
| Desktop shell E2E | **۷/۹ passed**؛ دو تست کنترل پنجره/نقشه‌برداری pointer قرمز |
| Accessibility E2E | **۵ passed + ۱ gated skip**؛ axe بدون serious/critical |
| Trusted-device key E2E | **۱ passed** در Chrome واقعی: کلید غیرقابل‌استخراج، JWK چهارعضوی، امضای P1363 |
| SBOM | ۱۸۵ کامپوننت، lock `efa0f098…`، `--check` سبز |
| Production audit | ۰ advisory / ۲۵۳ ورودی production |
| OSV | ۰ advisory / ۱۸۵ کامپوننت |
| Backup/restore | dump رمزنگاری‌شدهٔ GPG + restore واقعی: users=8، applications=8، audit=18,355، migrations=18 |
| Release bundle | بستهٔ منبع HEAD از کامیت تمیز `6e6293f` (۶۰ فایل، ۳۵۲,۶۳۹,۱۴۱ بایت، checksums 60/60 OK)؛ **unsigned**، Electron کهنه، MSI ارسالی ۳۲بیتی |
| Pentest مستقل | **انجام نشده** (E3؛ T7.1 BLOCKED) |

جزئیات خام: `.data/phase7/`، `docs/evidence/phase6-security-2026-12-07/`، `docs/evidence/phase4-msi-matrix-2026-12-07-green.json`، `docs/evidence/phase5-media-2026-12-07/`.

> **محدودیت ممیزی شاهد:** اسکریپت `scripts/audit/verify-matrix-evidence.mjs` فقط وجود مسیر/نام تست را بررسی می‌کند. ۲۲ ادعای TESTED/VERIFIED خارج از ۳۸ ردیف، شاهد را به‌صورت متن/دستور ثبت کرده‌اند و پیوند فایل صریح ندارند؛ ۳۸ ردیف برنامه به‌صورت مستقل توسط دو subagent بازبینی شد. این محدودیت در حکم نهایی لحاظ شده است.

## ۳. ماتریس ۳۸ ردیف باز (پس از ممیزی)

| ردیف | قابلیت | وضعیت فعلی | ممیزی مستقل | مانع |
|---|---|---|---|---|
| REF-004 | تحلیل رفتار TSplus | BLOCKED | BLOCKED-EXTERNAL | B-01، مجوز trial |
| ENF-005 | AppLocker/WDAC | TESTED (lab) | KEEP | تولیدی/توزیع سازمانی ندارد |
| ENF-009 | چند کاربر RDS | BLOCKED | BLOCKED-EXTERNAL | B-06، CAL |
| HOST-009 | worker هر کاربر | BLOCKED | KEEP | Session-0 و worker ندارد |
| HOST-010 | نصب‌کنندهٔ امضاشده | BLOCKED | BLOCKED-EXTERNAL | MSI قدیمی/۳۲بیتی، CA |
| TR-005 | WebRTC ورودی/رسانه | IN_PROGRESS | **DOWNGRADE** | input روی WS، TURN/WAN ندارد |
| TR-006 | صدای خروجی | TESTED | KEEP | فقط loopback میزبان |
| TR-007 | میکروفون | IN_PROGRESS | KEEP | monitor، نه دستگاه برنامه |
| SEC-005 | مرورگر مورد اعتماد | TESTED | KEEP | کلید نرم‌افزاری/بدون attestation |
| SEC-006 | Defender/EDR | IN_PROGRESS | KEEP | فقط readback میزبان |
| SEC-007 | فایروال ویندوز | IN_PROGRESS | KEEP | بدون enforcement/زمان‌بند |
| PERF-002 | تأخیر ورودی→نمایش | BLOCKED | KEEP | هارنس اجرا نشده |
| PERF-003 | بنچمارک کدک | BLOCKED | KEEP | benchmark ندارد |
| COMP-004 | سازگاری Server/RDS | IN_PROGRESS | KEEP | agent روی Server اجرا نشده |
| REF-005 | چاپگر مجازی | BLOCKED | BLOCKED-EXTERNAL | درایور/E2/E3 |
| REF-007 | اشتراک پوشه | IN_PROGRESS | **DOWNGRADE** | drive mapping ندارد |
| REF-008 | وب‌کم | TESTED | KEEP | فقط preview |
| REF-011 | AD/SAML | BLOCKED | BLOCKED-EXTERNAL | B-08 |
| REF-014 | بستهٔ Advanced Security | BLOCKED | KEEP | EDR/enforcement ناقص |
| REF-016 | RDS چندکاربره | BLOCKED | BLOCKED-EXTERNAL | CAL |
| REF-019 | ممیزی parity کامل | BLOCKED | BLOCKED-EXTERNAL | runtime TSplus/pentest |
| AUTH-009 | LDAP/AD/SAML/OIDC | IN_PROGRESS | KEEP | SAML/AD واقعی ندارد |
| ENF-004 | جداسازی OS/دسکتاپ | IN_PROGRESS | KEEP | F-001 |
| ENF-006 | NTFS/Open-Save | IN_PROGRESS | KEEP | Dialog cross-user تست نشده |
| SES-010 | failover سشن | IN_PROGRESS | KEEP (weak) | HA واقعی ندارد |
| TR-003 | RDP مرورگری | IN_PROGRESS | KEEP | guacd واقعی اجرا نشده |
| UI-011 | دسترس‌پذیری | IN_PROGRESS | **DOWNGRADE** | ۲ تست پنجره قرمز؛ دو مسیر در sweep نیست |
| SEC-013 | SBOM/اسکن CVE | IN_PROGRESS | KEEP | CI زمان‌بندی‌شده سبز/پنتست ندارد |
| OPS-006 | farm/gateway | IN_PROGRESS | KEEP | redundancy ندارد |
| COMP-003 | Win32/.NET/Office | IN_PROGRESS | KEEP | Office/WPF/UWP تست نشده |
| REF-006 | انتقال فایل | IN_PROGRESS | KEEP | drive/AV داخلی ندارد |
| REF-009 | farm/ticket | IN_PROGRESS | KEEP | HA ندارد |
| REF-010 | clipboard/file/audio | IN_PROGRESS | KEEP | کانال‌های کامل ندارد |
| REF-013 | موبایل/QR | IN_PROGRESS | KEEP | دستگاه فیزیکی ندارد |
| REF-017 | Electron | IN_PROGRESS | KEEP | packaged/signing/update ندارد |
| REF-018 | نصب/آپدیت/rollback | IN_PROGRESS | KEEP | apply واقعی سرویس‌محور ندارد |
| AUTH-008 | حساب محلی ویندوز | DISCOVERED | KEEP | vault/launch-as-user ندارد |
| ENF-010 | VM جداسازی | BLOCKED | BLOCKED-EXTERNAL | RAM/مجوز VM |

**تغییرات اعمال‌شده در این ممیزی:** `TR-005` و `REF-007` از TESTED به IN_PROGRESS و `UI-011` از TESTED به IN_PROGRESS تنزل یافتند. هیچ ردیفی بدون شاهد جدید ارتقا نیافت.

## ۴. یافته‌های امنیتی (اولویت‌دار)

| شدت | یافته | وضعیت پس از فاز ۷ |
|---|---|---|
| **Critical** | F-001: capture/input فقط «برنامه» را نشان می‌دهد، نه جداسازی OS؛ برنامهٔ منتشرشده به فایل/دسکتاپ دسترسی دارد | **باز / BLOCKED** — هیچ ادعای isolation نکنید |
| High | TLS/WSS بیرونی است؛ listener HTTP غیر-loopback در production رد نمی‌شود | **باز (deployment)** — reverse proxy اجباری |
| High | F-018: نشست تازه/دزدیده‌شده می‌توانست creds پایدار بسازد | **PARTIALLY MITIGATED**: `reauth_at`، MFA setup/enable با recent-auth، پاک‌سازی TOTP/passkey/recovery/devices در reset؛ **federated step-up وجود ندارد** و کاربران OIDC/LDAP بدون رمز محلی fail-closed می‌شوند |
| High | کاربران OIDC/LDAP بدون رمز محلی نمی‌توانند reauth را کامل کنند و از تغییر creds محلی fail-closed بیرون می‌مانند | مستند در `docs/TRUSTED_DEVICES.md`; نیاز به federated step-up آینده |
| Medium | `mustChangePassword` عملاً اجرا نمی‌شود | باز — قرارداد reset را در گزارش محدود می‌کند |
| Medium | F-019: reset/suspend revocation چند مرحله‌ای و غیراتمیک است؛ ورود هم‌زمان می‌تواند در فاصلهٔ ابطال‌ها نشست بسازد | باز — epoch/تراکنش و تست race لازم است |
| Medium | نرخ تلاش MFA disable / تغییر رمز و شمارندهٔ per-account | تا حدی: rate limit 10/min برای reauth/disable؛ شمارندهٔ کامل نیست |
| Medium | posture routes سراسری‌اند و به `security.read` هر org دیده می‌شوند | dedupe در-flight اضافه شد؛ محدودیت single-tenant مستند است |
| Medium | پورت پیش‌فرض drift فایروال ۱۸۰۲۰ بود | اصلاح به `NETPLUS_FIREWALL_PORT` یا `PORT` (پیش‌فرض ۸۰۸۰) |
| Medium | Defender با ASR فقط audit یا tamper نامعلوم «protected» می‌شد | اصلاح: حداقل یک ASR block و tamper=true لازم است |
| Medium | بستهٔ ارسالی/مجوزها: MSI قدیمی ۳۲بیتی، checksum/manifest ناسازگار، LGPL/WebRTC/OFL notices ناقص | OFL اضافه شد؛ MSI/manifest/LGPL همچنان blocker |
| Low | فهرست دستگاه‌های revoked در UI «فعال» نشان داده می‌شد | فیلتر active اصلاح شد |
| Low | اسکریپت audit وضعیت Defender، ExclusionPath را می‌خواند | حذف شد؛ exclusions جمع‌آوری نمی‌شود |

## ۵. شکست‌ها و محدودیت‌های تأییدشده

- **T0.1:** `tests/e2e/desktop-shell.spec.ts` هنوز ۲ تست قرمز دارد (کنترل restore/maximize و pointer mapping). تست‌ها به رفتار واقعی «شروع normal» هم‌راست شدند، اما رقابت resize/maximize در UI پایدار نیست. `UI-011` به IN_PROGRESS تنزل یافت؛ سبزکردن دروغین انجام نشد.
- **T7.1:** pentest مستقل انجام نشده؛ هیچ ادعای «امنیت تأییدشده» نداریم.
- **T7.2:** هیچ artifact دارای امضای CA/معتبر نیست؛ همه `NotSigned`.
- **T7.3:** CAL/ویندوز لایسنس‌شده/IdP/EDR خریداری یا فعال نشده؛ هیچ دور زدن grace/evaluation انجام نشد.
- **T7.4:** dump/restore رمزنگاری‌شده واقعی pass شد؛ زمان‌بندی/off-host/key rotation/DR کامل نیست.
- **T7.5:** همین گزارش + ماتریس بازتولیدشده؛ امضای بازبین مستقل هنوز باید ضمیمه شود.

## ۶. انتشار و مجوزها

- بستهٔ HEAD از **کامیت تمیز** ساخته شد: `release/netplus-0.1.0-pre-6e6293fde4c2-20261207T170646Z-phase7-final`؛ ۶۰ فایل، ۳۵۲,۶۳۹,۱۴۱ بایت، checksums 60/60 OK، اما unsigned؛ Electron کهنه و MSI ارسالی ۳۲بیتی/قدیمی است.
- MSI ارسالی `NetPlus-Host-Agent-x64.msi` هنوز artifact قدیمی ۳۲بیتی/پیلود قدیمی است؛ x64 سبز فقط در `.data/installer-build` است.
- `installer/windows/SHA256SUMS` و manifest با فایل فعلی Beta هم‌خوان نیستند؛ تا بازتولید، توزیع نکنید.
- Electron artifactها از ۲۰۲۶-۱۲-۰۲ و کهنه‌تر از سورس هستند.
- npm production: مجوزهای permissive؛ **LGPL-3.0** برای `sharp/libvips` و third-party notices مفقود WebRTC نیاز به بررسی حقوقی دارند. OFL وزیرمتن اضافه شد.
- Ghostscript همراه نیست؛ چاپ RDP همچنان تصمیم AGPL/تجاری است. RDS/CAL و CA و EDR و IdP و Office هزینه/منبع بیرونی‌اند.

## ۶.۱. بازبینی مستقل

بازبین مستقل در دور اول **REJECT** داد: سه ادعای امنیتی (MFA setup/enable، MFA disable و backup/MFA reset) با کد هم‌خوان نبودند و مورد اصلاح قرار گرفتند. در دور دوم **ACCEPT WITH CONDITIONS** داد؛ شرایط باقی‌مانده (شمارش تست ۱۲→۱۳، جملهٔ متناقض backup، ادعای OIDC/LDAP step-up و ابهام F-018) اصلاح شد و بازبین در تأیید نهایی **ACCEPT** داد. حکم «آماده نبودن تولید» تأیید شد. این تأیید، pentest مستقل یا گواهی تولید نیست.

## ۷. اقدامات بعدی (به ترتیب)

1. رفع race کنترل پنجره و سبزکردن کامل desktop-shell؛ سپس UI-011 را فقط با شاهد بازگردانید.
2. افزودن re-auth UI برای OIDC/LDAP و E2E پاک‌سازی IndexedDB/MFA.
3. افزودن تست‌های 429، cross-org revoke، WS device-revocation و ادمین hierarchy.
4. بازسازی MSI x64 از سورس فعلی، جایگزینی artifact ارسالی، بازتولید manifest/checksums و clean-VM install/upgrade/rollback.
5. بازتولید Electron و سپس امضای CA + timestamp (E2).
6. بررسی حقوقی LGPL/WebRTC/Ghostscript و افزودن notices به installer.
7. اجرای pentest مستقل (E3) و بستن F-001 با worker/desktop/session isolation.
8. فقط پس از این‌ها: بازتولید ماتریس و تغییر `REF-014`/`REF-019`.

## ۸. جمع‌بندی

NetPlus در وضعیت **آزمایشگاهی قابل ارزیابی** است و کنترل‌های واقعی متعددی دارد، اما **محصول تولیدی یا parity کامل نیست**. هیچ‌یک از ادعاهای «امنیت تأییدشده»، «نصب تمیز تولیدی»، «امضاشده»، «RDS تولیدی» یا «parity کامل» پشتیبانی نمی‌شود. این گزارش، شواهد مثبت و منفی را کنار هم نگه می‌دارد و تصمیم انتشار را به تأمین‌کنندگان بیرونی، بازبین مستقل و مالک محصول واگذار می‌کند.
