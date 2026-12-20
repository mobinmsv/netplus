# طراحی: انتقال واقعی RDP به مرورگر با IronRDP + RDCleanPath

تاریخ: ۲۰۲۶-۱۲-۲۰ · وضعیت: در انتظار تأیید · نوع: پروژه (چند فاز)

## ۱. هدف و چرایی

تجربهٔ دسکتاپ و برنامه‌های منتشرشدهٔ NetPlus باید دقیقاً مثل اتصال RDP نیتیو باشد، ولی داخل مرورگر:

- بدون موس فیک/overlay ساختگی؛ شکل و موقعیت نشانگر از پروتکل RDP (Pointer Update / Pointer Position PDU) بیاید.
- با همان کیفیت و تأخیر RDP؛ گرافیک از مسیر واقعی RDP (MS-RDPBCGR + MS-RDPEGFX/RemoteFX/H.264 با WebCodecs)، ورودی از FastPath Input، تغییر اندازه از MS-RDPEDISP.
- **حالت دسکتاپ:** نشست کامل Windows RDP (مثل `mstsc`) در مرورگر.
- **حالت برنامهٔ منتشرشده:** همان پشتهٔ RDP ولی در حالت **RemoteApp / RAIL (MS-RDPERP)**؛ فقط همان برنامه اجرا و نمایش داده می‌شود، بدون Explorer/دسکتاپ، با پنجرهٔ واقعی ویندوز، cursor و ورودی واقعی (رفتار TSplus HTML5 RemoteApp).
- احراز هویت و مجوزدهی NetPlus (ورود کاربر، RBAC، تخصیص برنامه، زمان‌بندی، نگهداری، audit و لغو فوری نشست) دست‌نخورده و server-side باقی می‌ماند.

### غیراهداف

- پیاده‌سازی RDP از صفر یا کلون پروتکل اختصاصی TSplus.
- ضبط تصویر با WGC/JPEG برای مسیر جدید RDP (مسیر قدیمی multi-session/WGC فقط به‌عنوان fallback legacy می‌ماند).
- ذخیرهٔ رمز ویندوز در دیتابیس یا ارسال آن به API/لاگ‌ها (در این فاز؛ Credential Vault/SSO فاز بعدی است).
- پشتیبانی از RDS CAL/VM ایزوله‌سازی فراتر از چیزی که ویندوز میزبان اجازه می‌دهد؛ RemoteApp ایزولگی در سطح نشست RemoteApp است، نه sandbox امنیتی.

## ۲. گزینه‌های بررسی‌شده

| گزینه | مزیت | عیب | نتیجه |
|---|---|---|---|
| **IronRDP WASM + RDCleanPath relay** (انتخابی) | کل پروتکل RDP در مرورگر با Rust/WASM؛ H.264/RemoteFX، cursor واقعی، RAIL/RemoteApp، resize داینامیک، clipboard/audio/drive/printer؛ relay فقط WebSocket↔TCP/TLS و بدون پردازش تصویر؛ بدون sidecar لینوکسی | حجم WASM ~۶MB؛ رمز ویندوز در حافظهٔ موقت مرورگر؛ RemoteApp فقط در build جدیدتر از npm فعلی (master بعد از افزودن RAIL) موجود است | **انتخاب شد** |
| Apache Guacamole/guacd | اسکافولد و کلاینت Guacamole در مخزن هست؛ رمز سمت سرور می‌ماند | سرور RDP را decode و دوباره به تصویر/JPEG/PNG encode می‌کند → latency و CPU بیشتر، H.264 passthrough ندارد؛ guacd 1.6.0 با FreeRDP3 برای RAIL باگ دارد؛ نیاز به daemon لینوکسی/WSL/Docker | رد شد (برای «همون سرعت RDP») |
| FreeRDP سرور + WebRTC/WebCodecs سفارشی | latency خوب بالقوه | باید خودمان channelها، RAIL، cursor، مجوزها و bridge را بنویسیم؛ ریسک و حجم بسیار بالا | رد شد |

تحقیق وب (مستندات مایکروسافت MS-RDPBCGR/MS-RDPEGFX/MS-RDPERP، مذاکرات Guacamole/FreeRDP و معماری عمومی TSplus HTML5) نشان می‌دهد TSplus هم RDP را از طریق gateway به WebSocket/Canvas می‌آورد و برای برنامه‌ها از RemoteApp/RAIL استفاده می‌کند. پیاده‌سازی ما از مشخصات باز Microsoft و IronRDP (مجوز MIT/Apache-2.0) استفاده می‌کند؛ مهندسی معکوس باینری TSplus برای این کار لازم نیست.

## ۳. معماری

```
Browser: React SessionPage (بدون WGC)
  └─ <iron-remote-desktop> (Svelte Web Component از @devolutions/iron-remote-desktop)
       └─ IronRDP WASM: MS-RDPBCGR / TLS+CredSSP(NLA) / GFX+H.264 / Pointer PDU /
                        FastPath Input / DISP / CLIPRDR / RDPSND / RAIL (RemoteApp)
            │ WebSocket (binary RDCleanPath) + ticket query/subprotocol
            ▼
NetPlus API (Node/TS)
  └─ /ws/rdp/... (Fastify WS)
       • Origin + HttpOnly cookie auth + one-time HMAC ticket (user/target/app/session/TTL)
       • RBAC/assignment/schedule/maintenance re-check
       • per-user/global caps, audit, immediate close on logout/revoke (session-sockets)
       • RDCleanPath relay: ASN.1 DER handshake، اتصال TCP/TLS فقط به مقصد ثابت server-side
         (target.rdp_host:rdp_port)، بازگرداندن گواهی/زنجیره به WASM، سپس relay خام فریم‌ها
       ▼
Windows RDP Host (127.0.0.2:3389؛ same host یا RDS)
  ├─ Desktop mode: نشست کامل RDP
  └─ RemoteApp mode (RAIL): فقط برنامهٔ مجاز از target/application config
```

### تصمیم‌های کلیدی

1. **پکیج وب:** از پکیج‌های رسمی `@devolutions/iron-remote-desktop` (0.12.1) و `@devolutions/iron-remote-desktop-rdp` (0.9.0) به‌عنوان پایه استفاده می‌شود. برای حالت RemoteApp (که در 0.9.0 منتشر نشده) یک build قابل‌تکرار از IronRDP با commit ثابت (شامل افزونه‌های `remoteApp`، `railWindowsCallback`، `railWindowCommand`، `railExecute`) تولید و به‌صورت artifact مجوزدار/pin‌شده در مخزن یا `packages/` نگه‌داری می‌شود؛ در صورت ممکن همین پکیج برای هر دو حالت استفاده می‌شود. (نبود Rust/wasm-pack روی این هاست و RAM کم از ریسک‌های فاز build است؛ در صورت بلاک شدن build، دسکتاپ با 0.9.0 تحویل و RemoteApp تا رفع بلاکر صادقانه BLOCKED می‌ماند.)
2. **Relay در همان Fastify API:** بدون guacd/FreeRDP/Java؛ مسیر `ws/rdp` موجود (Guacamole) جایگزین یا کنار گذاشته می‌شود و endpoint جدید RDCleanPath اضافه می‌شود. مقصد اتصال فقط از رکورد `rdp_targets` سرور خوانده می‌شود؛ URL/پورت از مرورگر پذیرفته نمی‌شود. ticket یک‌بارمصرف، کوتاه‌عمر، bound به auth session/user/target/app و gateway است؛ همان قواعد Origin/cookie/caps/audit/revoke مسیر RDP فعلی حفظ می‌شود.
3. **اعتبارنامهٔ ویندوز:** چون NLA/CredSSP واقعی در WASM انجام می‌شود، کاربر رمز حساب ویندوز را در فرم شروع نشست (در همان صفحه) وارد می‌کند؛ username/domain از هویت متصل یا target از پیش پر می‌شود. رمز فقط در حافظهٔ مرورگر به `credentialsCallback` می‌رود و هرگز به API/لاگ/DB فرستاده یا ذخیره نمی‌شود. بعداً می‌توان Credential Vault سرور یا Entra/Kerberos (قابلیت‌های موجود IronRDP) اضافه کرد.
4. **کیفیت و cursor:** `gfxH264(true)` (در صورت پشتیبانی WebCodecs؛ در غیر این صورت RemoteFX پروگرسیو)، `setCursorStyleCallback` برای رسم cursor واقعی RDP (data URL با شکل و hotspot)، `renderCanvas` روی canvas/Web Component، `canvasResizedCallback`/`resize` برای MS-RDPEDISP، `enableServerPointer` در صورت نیاز، کلایپ‌بورد متنی، صدا (RDPSND) و در فازهای بعدی drive/printer/mic/camera.
5. **حالت برنامه (RAIL):** target با `execution_mode='remoteapp'` و فیلدهای جدید `remote_app_program`/`args`/`working_dir` (یا استخراج از application منتشرشده) به IronRDP `remoteApp({program, arguments, workingDirectory})` می‌دهد؛ کاربر نمی‌تواند program دلخواه تعیین کند. پنجره‌های واقعی RAIL رسم می‌شوند؛ یک toolbar باریک NetPlus فقط کنترل‌های نشست/برگشت/پنجره‌ها را دارد، نه دسکتاپ یا taskbar جعلی. برنامه فقط با policy/RemoteApp host اجازه‌ی launch دارد؛ Explorer/دسکتاپ در نشست باز نمی‌شود.
6. **ادغام با محصول:** `RdpSessionPage` فعلی (Guacamole) با صفحهٔ جدید IronRDP جایگزین می‌شود؛ ادمین RDP targets فیلدهای RemoteApp را می‌گیرد؛ مسیرهای پرتال برای «دسکتاپ ویندوز» و برنامه‌های منتشرشده روی میزبان دارای RDP target به `/rdp/:targetId` یا launch ticket جدید هدایت می‌شوند. مسیر WGC/multi-session فعلی پشت flag باقی می‌ماند و دیگر مسیر پیش‌فرض دسکتاپ/برنامه نیست؛ حذف کامل آن در فاز پایانی پس از پذیرش انجام می‌شود.
7. **هم‌زیستی با RDP Wrapper:** مرورگر یک RDP client واقعی به پورت 3389 همین میزبان است؛ همان سیاست RDP Wrapper/termsrv اعمال می‌شود. اتصال مرورگر با حساب `test` مثل هر RDP client دیگر رفتار می‌کند (ممکن است نشست قبلی همان کاربر را reconnect/takeover کند). دیگر لازم نیست پنجرهٔ `mstsc` باز نگه داشته شود.

## ۴. اجزای پیاده‌سازی

- `apps/api/src/transport/rdp-rdcleanpath/`: کدک ASN.1 DER مخصوص RDCleanPath (request/response/error)، relay WebSocket↔TLS، pin/TOFU گواهی، سقف فریم/بافر/timeout، اتصال فقط به host:port ثابت target.
- `apps/api/src/ws/rdp-cleanpath.ts` (یا ارتقای `ws/rdp.ts`): auth/ticket/Origin/cookie/caps/audit/revoke با استفاده از runtime/registry موجود.
- `apps/api/src/routes/rdp.ts` + migration افزودنی: فیلدهای RemoteApp (`remote_app_program`, `remote_app_args`, `remote_app_working_dir`) و اعتبارسنجی؛ `launch` پاسخ شامل `transport: "ironrdp"`, `destination`, `wsPath`, `mode`, `remoteApp` (فقط سرور تعیین می‌کند), `ticket`.
- `apps/web/src/pages/RdpSessionPage.tsx`: Web Component `<iron-remote-desktop>`، فرم اعتبارنامه (فقط در حافظه)، انتخابگر کیفیت/صفحه‌کلید/کلیپ‌بورد/صدا، نمایش خطاهای NLA/RDCleanPath، toolbar کنترل پنجره‌های RemoteApp، اتصال مجدد، RTL/LTR و VibeFarsi.
- `apps/web/vendor` یا package: IronRDP core/RDP WASM + build manifest/license/SHA-256؛ تست بارگذاری WASM در Vite build.
- `apps/web/src/pages/admin/RdpTargetsPage.tsx`: انتخاب mode دسکتاپ/RemoteApp، program/args/dir، اتصال به application.
- تست‌ها: unit برای DER/RDCleanPath و relay و ticket؛ integration برای WS auth/revoke و مقصد ثابت؛ Playwright mocked برای UI/فرم/خطا؛ acceptance واقعی روی همین Windows host (desktop + RemoteApp با Notepad/Character Map) با شواهد FPS/latency/cursor و بررسی نبود WGC در مسیر جدید.

## ۵. ترتیب اجرا و پذیرش

1. **RDCleanPath relay** + تست‌های امنیتی/fail-closed؛ تست دستی با یک کلاینت WASM روی همین میزبان.
2. **صفحهٔ IronRDP دسکتاپ** (0.9.0 رسمی): اتصال واقعی به `127.0.0.2:3389`، NLA، H.264/RemoteFX، cursor واقعی، کیبورد/ماوس، resize، کلیپ‌بورد، صدا؛ اندازه‌گیری FPS/latency و ثبت شواهد.
3. **ادغام target/ticket/پرتال** و جایگزینی مسیر پیش‌فرض دسکتاپ با RDP؛ حفظ مسیر WGC به‌عنوان legacy/fallback.
4. **RemoteApp/RAIL:** build IronRDP با افزونه‌های RAIL (یا پکیج رسمی در صورت انتشار)، فیلدهای ادمین، صفحهٔ برنامهٔ منتشرشده، تنظیم/تأیید RemoteApp روی میزبان و تست واقعی isolation (بدون Explorer).
5. مستندات/ماتریس/محدودیت‌ها/شواهد و پاک‌سازی مسیر قدیمی در صورت تأیید.

## ۶. ریسک‌ها و محدودیت‌های صادقانه

- نبود Rust/wasm-pack و حافظهٔ آزاد کم (~۰.۸GB) برای build مرورگر IronRDP با RAIL؛ باید toolchain نصب و در زمان build منابع آزاد شود؛ در غیر این صورت RemoteApp تا رفع این بلاکر BLOCKED می‌ماند (دسکتاپ مستقل از آن قابل تحویل است).
- RemoteApp روی Windows 11 Pro به تنظیمات RemoteApp/سیاست میزبان وابسته است؛ باید روی همین هاست واقعاً تأیید شود.
- رمز ویندوز در حافظهٔ مرورگر است (مدل TSplus/Guacamole web-login)؛ تا فاز Vault/SSO این محدودیت امنیتی مستند می‌ماند.
- اجرای هم‌زمان چند نشست RDP با یک کاربر یا محدودیت‌های CAL همان محدودیت‌های ویندوز/RDP Wrapper را دارد؛ IronRDP آن‌ها را دور نمی‌زند.
- `<iron-remote-desktop>` از Svelte Web Component استفاده می‌کند؛ با React/Vite باید به‌صورت custom element مانت و استایل/تم NetPlus روی آن اعمال شود.
