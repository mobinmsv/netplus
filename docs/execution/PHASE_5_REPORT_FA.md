# گزارش Phase 5 — Media، دستگاه‌ها و تجربهٔ کلاینت (۲۰۲۶-۱۲-۰۹)

**حکم: Phase 5 acceptance gate = NOT PASSED.**
Gate B (Phase 3) و Phase 4 هم پاس نشده‌اند. در این پاس فقط چیزهایی که روی
این هاست قابل اثبات واقعی بودند پیاده و تست شدند؛ درایور/دوربین/نمایشگر دوم/
TURN عمومی و drive redirection همچنان BLOCKED هستند. هیچ ادعای media
redirection کامل، RDP/TSplus parity یا multi-user وجود ندارد.

## ۰. راستی‌آزمایی Phase 4

- commit `1cd8915` و فایل‌های `docs/PERFORMANCE_BENCHMARKS_2026-12-09.md`،
  `docs/PARITY_AUDIT_2026-12-09.md`، `docs/HA_DECISION.md` و
  `docs/VM_PER_APP_DECISION.md` موجود و معتبرند.
- تست‌های هدفمند Phase 4/مرتبط: display-selection 6، multi-monitor 5،
  rbac-escalation 4، network-settings 5 = **20 passed**.
- معماری transport حفظ شد: WebSocket JPEG/WebP + H.264/WebCodecs، WebRTC
  همچنان opt-in و LAN-only. هیچ مسیر جدیدی جایگزین آن نشد.

## ۱. S5.1 — Audio output، microphone و انتخاب دستگاه — IN_PROGRESS (slice واقعی)

### پیاده‌سازی

- `apps/web/src/lib/pcm-audio.ts`
  - `normalizeAudioDevices` / `listAudioDevices` برای input/output، برچسب
    پایدار قبل از اجازه، حذف تکراری و default-first.
  - `startMicCapture(..., { deviceId, onEnded })` با `deviceId: { exact }`،
    تشخیص `ended` و خطاهای permission/not-found/busy/overconstrained.
  - `PcmPlayer.setSinkId` برای انتخاب خروجی (در صورت پشتیبانی مرورگر).
  - AudioWorklet از ماژول same-origin `/audio-worklets.js` بارگذاری می‌شود
    (CSP `script-src 'self'` قبلاً blob را بلاک می‌کرد)؛ fallback
    `ScriptProcessorNode` برای HTTP.
  - خطای `SecureContextError` و پیام «میکروفون فقط روی HTTPS».
- `apps/web/src/pages/SessionPage.tsx`
  - دیالوگ «دستگاه‌های صوتی» با انتخاب میکروفون/خروجی، تازه‌سازی، درخواست
    اجازه، وضعیت خطا و `data-testid/data-state` برای تست.
  - `devicechange`، حذف دستگاه انتخاب‌شده، تغییر دستگاه هنگام فعال بودن،
    mic-state/track-ended recovery و toast غیرمرگبار برای خروجی ناموجود.

### تست و شاهد

- Unit: `tests/unit/audio-devices.test.ts` — **15 passed**.
- Integration: `tests/integration/session-media.test.ts` — **3 passed**
  (audio policy، denial webcam/mic بدون تماس با agent، chunk bounded).
- Real Chromium HTTPS (`https://192.168.1.74:8443`):
  - میکروفون واقعی انتخاب شد؛ `mic.state=active`؛ ۳۵ chunk PCM16 (RMS 137
    ambient) به render helper واقعی میزبان رسید.
  - خروجی واقعی Speakers انتخاب شد؛ `audio.state=active`.
  - fake tone: ۲۷ chunk، RMS 5,792 (مسیر غیرسایلنت).
- Real Chromium HTTP (`http://192.168.1.74:8080`):
  - audio فعال (ScriptProcessor fallback)؛ mic با پیام HTTPS-only رد شد.
- شواهد: `docs/evidence/phase5-media-2026-12-09/audio-devices-*.json`.

### محدودیت‌ها

- میکروفون همچنان **monitor** است؛ برنامهٔ منتشرشده آن را نمی‌بیند (درایور
  مجازی امضاشده لازم است).
- sync آکوستیک/A-V اندازه‌گیری نشد؛ قطع/وصل فیزیکی دستگاه تست نشد.
- loopback کل سیستم است، نه per-application.

## ۲. S5.2 — Printing — IN_PROGRESS / driver BLOCKED

- مسیر واقعی session-view → Microsoft Print to PDF → transfer یک‌بارمصرف
  دوباره روی disposable API+agent واقعی اجرا شد: PDF **6,738 bytes**،
  frame/input/process-tree cleanup هم PASS.
- API لیست ۲۰ job آخر را با status/size برمی‌گرداند.
- **BLOCKED:** چاپ از دیالوگ برنامهٔ دلخواه، virtual printer/port monitor،
  queue/cancel/preview، printer discovery و درایور امضاشده. `REF-005` باز است.

## ۳. S5.3 — Webcam — BLOCKED (سخت‌افزار)

- در ۲۰۲۶-۱۲-۰۹ هیچ دوربینی به این هاست متصل نیست؛ اجرای واقعی webcam
  ممکن نشد. شاهد تاریخی ۲۰۲۶-۱۲-۰۷ (۳ فریم ۶۴۰×۴۸۰) معتبر ولی قدیمی است.
- انتخاب دستگاه وبکم و virtual camera برای برنامه پیاده نشده؛ درایور
  امضاشده لازم است.

## ۴. S5.4 — Drive redirection — BLOCKED

- virtual drive/drive letter، WebDAV/SMB، Explorer/Open-Save، ACL/quota/
  revocation/audit مخصوص drive وجود ندارد. Shared folders و file transfer
  جایگزین drive redirection نیستند.

## ۵. S5.5 — WebRTC و TURN — IN_PROGRESS (credential slice)

- `apps/api/src/transport/webrtc/ice.ts`:
  - parse کردن JSON/comma برای `stun:`/`turn:`/`turns:`، سقف ۴/۶.
  - coturn REST credentials: `username=<expiry>:<nonce>` و
    `credential=base64(HMAC-SHA1(secret, username))`.
  - TTL clamp 300–86400 (default 3600)؛ secret کمتر از ۱۶ کاراکتر یا نبود
    TURN URL → fail closed.
  - secret هرگز به browser نمی‌رود؛ فقط credential مشتق‌شده.
- تست: `tests/unit/webrtc-ice.test.ts` — **7 passed**.
- Deployment: `docs/TURN_DEPLOYMENT.md` (coturn config، پورت‌ها، TLS،
  deny private peers، monitoring، مراحل تست WAN).
- **BLOCKED:** هیچ TURN/TLS عمومی، NAT، packet-loss، reconnection یا
  cross-browser matrix اجرا نشد. WebRTC همچنان default-off و LAN-only است.

## ۶. S5.6 — Multi-monitor — IN_PROGRESS / real display BLOCKED

- کد موجود (گزارش display در hello، انتخاب monitor در launch، switch زنده،
  اعتبارسنجی و persistence) دست‌نخورده باقی ماند.
- تست‌ها: unit 6 + integration 5 = **11 passed**.
- این هاست فقط **یک** نمایشگر دارد؛ multi-head، hot-plug، orientation و
  per-monitor DPI واقعی تست نشد. هیچ ادعای multi-monitor فیزیکی نیست.

## ۷. S5.7 — Branding، custom domain و Role editor — VERIFIED (single-tenant)

- Branding موجود (لوگو/رنگ/تم/زبان/اعلان/footer/login/boot) با اعتبارسنجی
  `data:image/png|jpeg|webp` یا HTTPS و audit بدون مقدار.
- Custom domain از طریق `PUBLIC_ORIGIN` در network settings + reverse proxy/TLS
  پشتیبانی می‌شود؛ DNS/گواهی خودکار نیست.
- Role editor: ساخت/ویرایش/حذف نقش، جلوگیری از escalation، نقش‌های سیستمی
  immutable، `ROLE_IN_USE` و inheritance مجوز نقش توسط کاربر.
- تست جدید: `tests/integration/branding-roles.test.ts` — **3 passed**.
- محدودیت: نقش‌ها flat هستند (hierarchical inheritance نداریم)؛ page template
  و localization editor کامل نیست.

## ۸. تست و کیفیت

- Unit/integration جدید: 15 + 7 + 3 + 3 = **28 تست**.
- Full suite: **796 passed + 3 skipped across 98 files, 0 failed** (`pnpm test`، 495.97 s، 2026-12-09).
- Commits: `ed78082` (Phase 5) + `37a4ad7` (mic-stop-on-device-switch fix).
- `pnpm typecheck`: green (api, host-agent, web).
- `pnpm build`: green (API, host-agent + WGC helper, web).
- Real smoke: `NETPLUS_AGENT_ISOLATION=off NETPLUS_REAL_PRINT=1
  pnpm test:windows:disposable` → **PASS** (PDF 6,738 B).
- بدون isolation، اجرای restricted عمداً fail-closed می‌شود؛ این یک باگ محصول
  نیست، سیاست امنیتی است.

## ۹. Gate

| معیار | نتیجه |
|---|---|
| S5.1 audio/mic/device | slice واقعی؛ app-level mic و sync/reconnect کامل **BLOCKED** |
| S5.2 printing | session-view PDF واقعی؛ app print/virtual driver **BLOCKED** |
| S5.3 webcam | **BLOCKED** (no camera/app driver) |
| S5.4 drive redirection | **BLOCKED** |
| S5.5 TURN/WAN | credentials + doc؛ real TURN/WAN **BLOCKED** |
| S5.6 multi-monitor | code/tests؛ real multi-display **BLOCKED** |
| S5.7 branding/domain/roles | **VERIFIED** (single-tenant) |

**Phase 5: NOT PASSED.**

## ۱۰. قدم بعدی

1. برای S5.2/S5.3: درایور امضاشده + دوربین واقعی + clean VM.
2. برای S5.4: طراحی virtual drive/WebDAV با ACL/quota/revocation واقعی.
3. برای S5.5: coturn عمومی + TLS + تست WAN/packet-loss/reconnect.
4. برای S5.6: هاست چندنمایشگری و DPI/hot-plug.
5. سپس full media matrix و به‌روزرسانی traceability.
