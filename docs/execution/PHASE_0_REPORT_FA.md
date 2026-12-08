# گزارش Phase 0 — خط مبنای Stable 1.0

**تاریخ:** ۲۰۲۶-۱۲-۰۸  
**شاخه:** `main`  
**Commit شاهد:** `adf394c`  
**طرح:** `docs/superpowers/plans/2026-12-08-netplus-stable-release.md`  
**وضعیت Gate A:** **PASS برای دامنهٔ موجود** (اجرای GitHub-hosted CI از این ماشین ادعا نمی‌شود)

---

## ۱. نتیجهٔ کلی

Phase 0 با هدف «حقیقت، CI، بستن H.264 و بهداشت انتشار» تکمیل شد. هیچ ردیفی
صرفاً به‌خاطر وجود UI یا کامپایل شدن VERIFIED نشد. مشکل قدیمی E2E مربوط به
Chrome تکراری پنجره در نشست‌های Application برطرف شد و رفتار جدید (titlebar
واقعی ویندوز + کنترل‌های دسترس‌پذیر برای کیبورد) تست شد.

مهم‌ترین تغییر محصولی این فاز:

- در نشست Application، فقط titlebar واقعی ویندوز داخل فریم دیده می‌شود؛
  titlebar مصنوعی حذف شده است.
- برای دسترس‌پذیری، یک گروه `sr-only` با کنترل‌های واقعی minimize /
  maximize-restore / close اضافه شد که اکشن‌ها را از طریق session socket به
  ویندوز می‌فرستد. ظاهر تکراری ایجاد نمی‌کند.
- تست‌های desktop-shell به رفتار native جدید به‌روزرسانی شدند و ۹/۹ سبز شدند.

## ۲. تسک‌ها

### S0.1 — همگام‌سازی ماتریس و traceability — VERIFIED

- `scripts/docs/generate_matrix.py` برای ردیف‌های `TR-001`، `TR-002`،
  `TR-005`، `HOST-004` و `PERF-002` به‌روزرسانی شد تا H.264/WebCodecs و
  محدودیت‌های واقعی آن (TLS، ffmpeg، fallback، عدم input-to-photon) منعکس شود.
- `docs/FEATURE_MATRIX.json`، `docs/FEATURE_MATRIX.md` و
  `docs/REQUIREMENTS_TRACEABILITY.csv` بازتولید شدند: ۱۲۹ ردیف، بدون
  ارتقای بی‌شاهد وضعیت.
- `AGENTS.md` از آمار کهنهٔ ۷۲۶/۸۸ به **۷۶۱ passed + ۲ skipped / ۹۳ فایل**
  به‌روزرسانی شد و H.264 به وضعیت verified اضافه شد.

### S0.2 — بستن H.264 — VERIFIED

- `docs/H264_TRANSPORT.md` شامل معماری، الزام secure context/TLS، نصب
  ffmpeg و لایسنس، رفتار recording، keyframe بعد از resize/reconnect،
  محدودیت‌های level 4.0 و روش اندازه‌گیری است.
- `scripts/bench/codec-transport.mjs` به‌عنوان harness قابل‌تکرار برای نمونهٔ
  transport واقعی مرورگر اضافه شد (env-based، بدون secret هاردکد).
- تست `tests/integration/recording.test.ts` یک فریم H.264 را در نشست
  recording-on ارسال می‌کند و تأیید می‌کند در آرشیو JPEG نوشته نمی‌شود.
- تست واقعی قبلی: Chromium روی HTTPS، ۸۱ فریم H.264، key + deltaهای ~۵۰
  بایتی، badge `H.264`؛ روی HTTP badge `JPEG`. شاهد در docs ثبت شد.
- نمونهٔ transport: H.264 حدود ۳۳ KB/s در برابر JPEG حدود ۲۱۰ KB/s در همان
  سناریوی حرکت ماوس؛ **نه** input-to-photon و **نه** مقایسه با RDP/TSplus.

### S0.3 — خط مبنای سبز و رفع drift — VERIFIED

- `pnpm -r typecheck` → سبز.
- `pnpm test` → **۷۶۱ passed + ۲ skipped / ۹۳ فایل / ۰ failed** (۴۹۵ ثانیه،
  شامل تست واقعی ffmpeg).
- `pnpm build` → سبز (API/web/host-agent).
- Accessibility: **۵ passed + ۱ gated skip**، صفر serious/critical.
- Desktop shell: **۹/۹ سبز** (native chrome، fixed-size، pointer mapping،
  cursor، popup end، end-session).
- `tests/integration/recording.test.ts` جداگانه پس از افزودن guard اجرا و
  سبز شد.
- CI/supply-chain workflowهای موجود (`ci.yml` و `supply-chain.yml`) بررسی
  شدند: unit/integration/build و audit/OSV/SBOM را پوشش می‌دهند. E2E
  Playwright هنوز در GitHub CI اجرا نمی‌شود و این به‌عنوان محدودیت ثبت شد.

### S0.4 — Backup/restore و چک‌لیست انتشار — VERIFIED

- dump رمزنگاری‌شده با GPG AES256 از `netplus_demo` گرفته شد.
- restore به دیتابیس throwaway `netplus_phase0_restore_test` انجام شد.
- شمارش‌ها در مبدأ و مقصد یکسان:
  `users=1 | applications=4 | audit_events=262 | schema_migrations=21`.
- SHA-256 فایل dump ثبت شد؛ فایل در `.data/backups` (gitignored) است.
- `docs/STABLE_RELEASE_CHECKLIST.md` به‌عنوان چک‌لیست Stable 1.0 اضافه شد؛
  چک‌لیست تاریخی ۲۰۲۶-۱۲-۰۲ در `docs/RELEASE_CHECKLIST.md` حفظ شد.

### S0.5 — بهداشت و provenance — VERIFIED

- اسکن targeted برای private key/cloud key/GitHub token/`sk-` → چیزی پیدا نشد.
- `docs/UNTRACKED_REVIEW_2026-12-08.md` اضافه شد و برای هر فایل untracked
  تصمیم ثبت شد:
  - `TRUTH_PASS`، `prompts/MASTER_PARITY_PROMPT.md` و
    `vm-boot-when-safe.ps1` پس از بررسی commit شدند.
  - `skills/README.md` tracked شد؛ کاتالوگ سوم‌شخص `skills/opencode/`
    به‌دلیل لایسنس‌های ناقص gitignore شد و به‌عنوان local-only ثبت شد.
- `pnpm audit --prod` → ۰ high/critical (۲۶۱ production entry، ۱ moderate).
- OSV → ۰ high/critical (۱۹۳ کامپوننت، ۱ moderate).
- `docs/KNOWN_LIMITATIONS.md` برای H.264، secure context، ffmpeg،
  recording-only-JPEG و وضعیت backup به‌روزرسانی شد.

## ۳. تغییرات محصولی این فاز

| فایل | تغییر |
|---|---|
| `apps/web/src/pages/SessionPage.tsx` | `nativeWindowControls` فقط برای نشست Application؛ نشست Desktop مسیر خودش را دارد |
| `apps/web/src/components/RemoteAppDesktop.tsx` | گروه `sr-only` کنترل‌های native + حذف titlebar مصنوعی در حالت native |
| `tests/e2e/desktop-shell.spec.ts` | بازنویسی تست‌ها برای native chrome؛ mock کردن portal applications/sessions؛ ۹/۹ |
| `tests/e2e/accessibility.spec.ts` | انتظار کنترل‌های native به‌جای snap menu مصنوعی |
| `tests/helpers/fake-agent.ts` | `sendH264Frame` برای تست guard ضبط |
| `tests/integration/recording.test.ts` | تأیید ننوشتن فریم H.264 در آرشیو |

## ۴. Gate A

| معیار | نتیجه |
|---|---|
| Typecheck | PASS |
| Full suite | PASS (۷۶۱ + ۲ skip) |
| Web/API/agent build | PASS |
| Accessibility | PASS (۵ + ۱ gated skip) |
| Desktop shell | PASS (۹/۹) |
| Matrix/traceability | PASS |
| H.264 HTTP/HTTPS + recording | PASS |
| Backup/restore رمزنگاری‌شده | PASS |
| Audit/OSV | PASS (۰ high/critical) |
| Secrets/untracked review | PASS |

**Gate A: PASS برای دامنهٔ موجود.** اجرای CI روی GitHub از این ماشین انجام
نشده؛ E2E در CI نیست؛ این دو محدودیت باقی می‌مانند.

## ۵. کار بعدی

Phase 1 از `S1.1` (H.264 raw-frame + hardware encoder) یا کارهای E0 دیگر
(`S1.2` file transfer، `S1.3` clipboard، `S1.5` HA، `S1.6` SAML/OIDC،
`S1.7` mobile/QR، `S1.9` compatibility) شروع می‌شود. `S1.4` (RDP واقعی) تا
guacd/RDS و لایسنس بیرونی BLOCKED است.

## ۶. محدودیت‌های صادقانهٔ این فاز

- H.264 فقط در secure context کار می‌کند؛ HTTP به JPEG برمی‌گردد.
- ffmpeg در ریپو bundle نیست؛ لایسنس build آن مسئولیت اپراتور است.
- recording همچنان JPEG-only است.
- benchmark فعلی transport است، نه input-to-photon؛ PERF-002 باز است.
- E2E روی Chrome محلی اجرا شد، نه GitHub CI.
- backup در `.data` محلی است؛ off-host/scheduling باقی است.
- هیچ قابلیت خارجی (CAL/RDS، signing، driver، AD/Entra، TSplus runtime)
  در این فاز اضافه یا ادعا نشد.

---

## ۷. بازبینی مجدد Phase 0 — پس از S1.1/S1.2 (۲۰۲۶-۱۲-۰۸)

Phase 0 ابتدا در `adf394c` بسته شد. این بازبینی شکاف‌های باقی‌ماندهٔ همان دامنه را
بدون تغییر تاریخچه بست:

- **CI:** یک job جدید `e2e-desktop-shell` به `.github/workflows/ci.yml` اضافه شد
  که web build را با Vite preview سرو می‌کند و با Chromium bundled تست
  desktop-shell را اجرا می‌کند. `playwright.config.ts` با
  `PLAYWRIGHT_BUNDLED=1` سازگار شد. همین سناریو روی `http://127.0.0.1:4173`
  لوکال اجرا و **۹/۹ سبز** شد. اجرای GitHub-hosted CI همچنان ادعا نمی‌شود.
- **Configuration recovery:** `scripts/backup/backup-config.ps1` و
  `scripts/backup/restore-config.ps1` اضافه شدند (archive + SHA-256 manifest +
  GPG AES256 + retention + restore به پوشهٔ بازبینی بدون overwrite خودکار).
  drill واقعی با یک فایل disposable: source/restored SHA-256 یکسان
  (`66DA28...D6D8146`). `docs/BACKUP_RESTORE.md` شامل DB، config و checksum
  artifact است.
- **Release checksums:** آخرین bundle محلی
  `netplus-0.1.0-pre-6e6293fde4c2-...-phase7-final` با
  `sha256sum -c checksums.sha256` معتبر شد؛ صریحاً قدیمی و unsigned است و
  artifact Stable 1.0 نیست.
- **Truth/architecture:** `docs/ARCHITECTURE_TRUTH_2026-12-08.md` اضافه شد
  (تناقض‌ها، فرض‌های مستندنشده، mocked/partial/broken، traceability).
- **License/supply chain:** `docs/LICENSE_REVIEW_2026-12-08.md`؛ بدون dependency
  جدید؛ ffmpeg خارجی/GPL، sharp/libvips و WebRTC noticeها به‌عنوان blocker
  باقی‌مانده ثبت شدند.
- **Traceability:** REF-006 با admin transfer browser به‌روزرسانی و ماتریس
  بازتولید شد.
- **شواهد جدید:** full suite **۷۶۴ passed + ۲ skipped / ۹۳ فایل** (۴۱۲ ثانیه، لاگ
  `phase0-reverify-full-test.log`؛ S1.1 سه تست encoder اضافه کرد)، accessibility full admin sweep **۱۵ route، ۰
  serious/critical**، mobile QR **۳/۳**، file-transfer **۱۱/۱۱**، و admin
  transfer browser (metadata-only، بدون path/hash/token).

### Gate A — بازبینی

- Traceability: PASS
- H.264 behavior/limits: PASS
- Test/build/E2E: PASS (CI job جدید لوکال سبز؛ GitHub CI اجرا نشده)
- Backup/restore DB + config: PASS
- Security/dependency/license review: PASS با blockerهای مستند (unsigned،
  ffmpeg/GPL، sharp/WebRTC notices)
- **Gate A همچنان PASS برای دامنهٔ موجود**؛ Stable/Parity ادعا نمی‌شود.

Commits بازبینی: `e4852ee` (S1.1 H.264 encoder selection/benchmark)،
`55dbf07` (S1.2 admin transfer browser)، و `5268ba5` (مستندات/CI/بکاپ بازبینی).
