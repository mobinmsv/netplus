# پل چندنشستی Agent ↔ Session Supervisor (MULTI-SESSION worker bridge)

تاریخ: 2026-12-20. دامنه: اجرای نشست‌های دسکتاپ NetPlus در Windows Session مستقل برای هر کاربر NetPlus که هویت ویندوزی‌اش به SID فعال وصل است. این قابلیت روی همان معماری Session Supervisor/Worker موجود ساخته شده و پچ یا بایپس داخلی اضافه نمی‌کند.

## خلاصهٔ معماری

```
HostAgent (تعامل کاربر اصلی، یک اتصال WebSocket به API)
   │  hello: reported شامل "multi-session-worker" وقتی bridge آماده است
   │  launch { windowsSid }  ──▶  desktop session
   │        │
   │        ├─ SID = کاربر جاری Agent → مسیر محلی قبلی (بدون تغییر)
   │        └─ SID دیگر → Supervisor Bridge (loopback 127.0.0.1 + token)
   │                              │
   │                              ▼
   │                  Session Supervisor (LocalSystem، Session 0)
   │                    ├─ WTS enumeration / WTSQueryUserToken
   │                    ├─ یک Worker به‌ازای هر Windows Session فعال
   │                    └─ IPC v3 (HKDF جهت‌دار، nonce، transcript)
   │                              │
   ▼                              ▼
API/Browser  ◀── binary JPEG frames ── HostAgent ◀── worker frame/input ── Session Worker (Session N)
```

- **تشخیص قابلیت:** `collectWindowsDiscovery` مقدار واقعی `TermService\Parameters\ServiceDll` را می‌خواند. اگر روی Client OS مقدار `rdpwrap.dll` باشد، `independentSessionSupport="yes"` و `concurrentSessionCapacity=2` با هشدار `CLIENT_OS_TERMINAL_SERVICES_WRAPPER` گزارش می‌شود؛ در غیر این صورت همان تک‌نشستی `no/1` می‌ماند.
- **اعلام Agent:** Agent در `hello` فقط زمانی `multi-session-worker` را اعلام می‌کند که Supervisor Bridge در دسترس و احراز هویت‌شده باشد؛ پس Broker بدون Worker واقعی اجازهٔ نشست دوم نمی‌دهد.
- **Broker:** همان منطق موجود `evaluateAllocation`: `independentSessionSupport=yes` + `multi-session-worker` + سقف ظرفیت. `launchApplication` حالا `windowsSid` را در پیام `launch` به Agent می‌فرستد.

## پل Supervisor (فایل‌های جدید)

| ماژول | نقش |
|---|---|
| `apps/host-agent/src/supervisor-bridge.ts` | سرور loopback در Supervisor (SYSTEM) و کلاینت Agent |
| `apps/host-agent/src/remote-session.ts` | نشست دسکتاپ RemoteWorkerSession، ترجمهٔ ورودی و polling فریم |
| `apps/host-agent/src/session-supervisor.ts` | `getWorkerSessions()` و `waitForWorkerBySid()` |
| `apps/host-agent/src/supervisor.ts` | سوییچ‌های `--bridge-file`، `--bridge-owner-sid` |
| `apps/host-agent/src/agent.ts` | مسیریابی `launch` بر اساس `windowsSid`، ارسال/دریافت frame و input |

### پروتکل Bridge

- فقط `127.0.0.1` و پورت تصادفی؛ token تصادفی ۲۵۶ بیتی (۶۴ hex) که Supervisor در فایل `supervisor-bridge.json` می‌نویسد.
- روی ویندوز ACL فایل فقط `SYSTEM` و SID کاربر Agent است (`icacls /inheritance:r`).
- عملیات مجاز: `list`، `wait` (بر اساس SID)، و `request` با عمل‌گرهای `identity`، `frame`، `input`، `window`.
- پاسخ‌ها فقط کد خطای کوتاه دارند؛ token در log نوشته نمی‌شود.

### جریان نشست

1. کاربر NetPlus با SID وصل‌شدهٔ `B` (متفاوت از کاربر جاری Agent) یک Desktop Session می‌سازد.
2. Broker مجاز بودن را بررسی و `launch` همراه `windowsSid` ارسال می‌کند.
3. Agent از Supervisor worker آماده با SID واقعی `B` را می‌خواهد (`wait`)، سپس `identity` را برای تطبیق SID و Windows Session تأیید می‌کند.
4. Agent worker را در حالت capture/input نگه می‌دارد، هر ~۲۰۰ms تا سقف ۵fps فریم `frame` می‌گیرد و به‌صورت فریم باینری استاندارد Agent به API می‌فرستد.
5. ورودی‌های ماوس/کیبورد/چرخ ماوس از API به Agent و سپس به worker همان Session می‌رود. مختصات نرمال‌شده به مختصات فیزیکی مانیتور مقصد تبدیل می‌شود.
6. با `terminate` یا بسته‌شدن session، polling متوقف می‌شود (worker برای Windows Session باقی می‌ماند).
7. اگر worker/Session از بین برود (۱۰ خطای متوالی فریم یا logoff)، نشست NetPlus با `ended` بسته می‌شود.

## راه‌اندازی

پیش‌نیاز: Supervisor باید به‌صورت LocalSystem اجرا شود تا `WTSQueryUserToken` برای Session کاربر دیگر کار کند، و فایل کانفیگ Agent (فقط فیلدهای عمومی `hostId`/`server`/`controlPublicKeyPem`) در مسیر قابل‌خواندن برای SYSTEM باشد.

```powershell
# نصب به‌صورت سرویس (نیازمند WinSW و دسترسی Administrator)
powershell -ExecutionPolicy Bypass -File scripts\windows\install-session-service.ps1 `
  -InstallDir "C:\Program Files\NetPlus" `
  -AgentConfig "C:\ProgramData\NetPlusHostAgent\agent.json" `
  -WinSWExe "<path>\WinSW-x64.exe" `
  -BridgeOwnerSid "<SID کاربر Agent>"
```

قالب `apps/host-agent/service/netplus-session-supervisor.xml` با این آرگومان‌ها اجرا می‌شود:

```
--config <agent.json> --state-dir <...> ... --allow-capture --allow-input
--bridge-file <...>\supervisor-bridge.json --bridge-owner-sid <SID>
```

مسیر پیش‌فرض Agent: `%ProgramData%\NetPlusHostAgent\supervisor-bridge.json` یا متغیر `NETPLUS_SUPERVISOR_BRIDGE_FILE`.

## محدودیت‌های صادقانهٔ نسخهٔ حاضر

- فقط **دسکتاپ کامل** برای SID متفاوت پشتیبانی می‌شود؛ اجرای برنامهٔ منتشرشده (application) در Session کاربر دیگر هنوز Worker launch ندارد و با `remote_session_desktop_only` رد می‌شود.
- در مسیر Remote: کلیپ‌بورد، فایل‌ترنسفر، صدا/میکروفون/وبکم، چاپ و H.264 پیاده‌سازی نشده (فقط JPEG تا ~۵fps با scale ≤ 0.5). monitor انتخاب‌شده هم نادیده گرفته می‌شود و primary monitor آن Session گرفته می‌شود.
- وجود Windows Session فعال برای SID هدف الزامی است؛ نشست‌ها توسط خود ویندوز/RDP ساخته می‌شوند و NetPlus نشست Windows نمی‌سازد. اگر Session فعال نباشد `launch` با `windows_session_not_active` شکست می‌خورد.
- نصب دائمی سرویس همچنان به باینری WinSW وابسته است (بلاکر بسته‌بندی 10A)؛ اسکریپت لازم است ولی WinSW داخل مخزن vendor نشده است.
- روی همان ویندوز، باید Terminal Services واقعاً multi-session شود (مثلاً RDP Wrapper نصب و فعال باشد): `ServiceDll` باید به `rdpwrap.dll` اشاره کند. صرف وجود فایل‌های نصب‌کننده کافی نیست.

## تست‌ها

- `tests/unit/supervisor-bridge.test.ts` (احراز هویت، ACL/توکن، list/wait/request، خطاها)
- `tests/unit/remote-session.test.ts` (ترجمهٔ ورودی، فریم، SID mismatch، توقف polling)
- `tests/unit/agent-remote-session.test.ts` (مسیریابی launch بر اساس SID، fail-closed بدون bridge، رد application)
- `tests/unit/windows-discovery.test.ts` (تشخیص `rdpwrap.dll` و قابلیت)
- `tests/unit/agent-control-validation.test.ts` (اعتبارسنجی `windowsSid` در پیام launch)
- تست زنده: Supervisor + Bridge + Worker در Session 1 همین هاست؛ `frame` واقعی 800×450 (source 1600×900)، `input` واقعی; Agent گزارش `multi-session-worker` در `hello`.

### تأیید سرتاسری 2026-12-20 (این هاست)

- `pnpm test`: **949 passed + 3 skipped (119 files), 0 failed**.
- پس از اصلاح `--session` (بدون آرگومان = همهٔ نشست‌ها): 58 تست focused پاس؛ typecheck/build پاس.
- با نصب بیرونی RDP Wrapper (ServiceDll=`rdpwrap.dll`، INI با بخش `[10.0.22000.1]`) دو Windows Session فعال شد (1 console، 2 RDP).
- Supervisor به‌صورت LocalSystem worker هر دو Session را با `wts-token` ساخت؛ HostAgent `multi-session-worker` را گزارش کرد و Host Capability برابر `yes/2` شد.
- کاربر NetPlus با SID کاربر Session 2 یک نشست broker ساخت (`201`)؛ WebSocket `/ws/session/:id` وضعیت `launching → running` و اولین فریم JPEG (512×384، 3681 بایت) را از Worker همان Session دریافت کرد؛ `input` ماوس ارسال و `logoff` با `200` انجام شد.
- شواهد: `research/competitive/evidence/E-035-multi-session-worker-bridge-2026-12-20.log`.

### رابط کاربری تست چند‌نشستی (2026-12-20)

- **مدیریت چند کاربره:** راهنمای گام‌به‌گام تست، نمایش نشست‌های ویندوز میزبان، ستون «کاربر NetPlus» با اتصال/قطع اتصال یا ساخت کاربر جدید (رمز یک‌باره با دکمهٔ کپی)، و تخصیص سریع «دسکتاپ ویندوز» به کاربر متصل‌شده.
- **پرتال:** اگر کاربر هویت ویندوزی متصل داشته باشد، «باز کردن دسکتاپ» به‌طور خودکار `POST /api/v1/portal/windows/sessions` (broker) را صدا می‌زند، برچسب حساب ویندوزی و توضیح نشست را نشان می‌دهد؛ کاربر بدون هویت متصل همان مسیر قبلی launch را دارد.
- `lib/api.ts`: گزینهٔ `silentUnauthorized` برای probe اختیاری هویت تا ۴۰۱ آن نشست را نبندد.
- تست‌ها: `pnpm --filter @netplus/web typecheck` و build پاس؛ ۲۲ تست Playwright (multi-user-dashboard، portal-multi-session، desktop-shell، mobile-qr) پاس.
- شواهد: `research/competitive/evidence/E-036-multi-session-ui-2026-12-20.log`.
