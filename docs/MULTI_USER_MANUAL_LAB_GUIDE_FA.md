# راهنمای دستی آزمایش چند کاربره — حساب‌های محلی ویندوز

تاریخ: 2026-12-11 · نسخه: NetPlus 0.1.0 (پیش‌انتشار)

این سند گام‌به‌گام برای یک آزمایشگاه **قابل دور ریختن** است: ساخت دو کاربر محلی ویندوز،
کشف و اتصال هویت آن‌ها در NetPlus، ثبت شناسه‌ی نشست‌ها، بررسی Worker/IPC و مالکیت
نشست، آزمون رد دسترسی بین کاربران و جمع‌آوری شواهد. این سند **ادعای چند‌کاربره بودن،
RDP یا جداسازی سیستمی نمی‌کند**؛ محدودیت‌های واقعی در پایان آمده است.

> ⚠️ این آزمون را روی میزبان تولیدی اجرا نکنید. حذف/غیرفعال‌سازی حساب ویندوز یک عملیات
> واقعی و برگشت‌ناپذیر است. نام حساب آزمایشی را با پیشوند `NPTest_` بسازید.

---

## ۰. پیش‌نیازها

| مورد | مقدار |
|---|---|
| سیستم عامل میزبان | Windows 11 Pro/Enterprise (Client) یا Windows Server با RDS |
| حساب مدیر | یک حساب Administrator روی همان میزبان |
| NetPlus | PostgreSQL + API + Web (طبق `AGENTS.md`) |
| عامل میزبان | `apps/host-agent`، ثبت‌شده با نشانه‌ی یک‌بار‌مصرف |
| دسترسی Administrator عامل | **برای ساخت/حذف/تغییر حساب الزامی است** |
| شبکه | localhost؛ برای HTTPS و WebCodecs طبق `docs/H264_TRANSPORT.md` |

### اجرای عامل با دسترسی Administrator

عامل عادی (غیر‌ارتقایافته) فقط می‌تواند لیست حساب‌ها را بخواند. برای تغییر حساب‌ها:

1. کنسول PowerShell را با **Run as administrator** باز کنید.
2. همان دستور توسعه‌ی عامل را در آن کنسول اجرا کنید:

```powershell
pnpm --filter @netplus/host-agent start -- --server http://127.0.0.1:8080 --token <one-time-token> --name HOST-01 --config .data/agent.json
```

3. در صفحه‌ی «حساب‌های ویندوز» وضعیت بالای جدول باید **«عامل ارتقایافته»** را نشان دهد.
4. اگر سرویس `NetPlusHostAgent` را نصب کرده‌اید، سرویس باید با حساب Administrator
   (نه LocalSystem بدون دسترسی لازم به SAM محلی در برخی تنظیمات) و به‌صورت ارتقایافته
   اجرا شود؛ پس از تغییر، سرویس را restart کنید. در این آزمایشگاه سرویس متوقف است و
   عامل دستی استفاده می‌شود.

> محصول هرگز از مرورگر فرمان دلخواه اجرا نمی‌کند. اگر عامل ارتقایافته نباشد، API با
> کد `BLOCKED_PRIVILEGE` پاسخ می‌دهد و **هیچ تغییری** روی ویندوز انجام نمی‌شود.

---

## ۱. ساخت دو کاربر محلی در NetPlus

مسیر: **مدیریت → حساب‌های ویندوز** (`/admin/windows-accounts`)

1. میزبان را از فهرست انتخاب کنید.
2. در فرم «ساخت حساب محلی»:
   - نام کاربری: `NPTest_user1` (۱ تا ۲۰ نویسه؛ نویسه‌های `\ / [ ] : ; | = , + * ? < > "` و
     کاراکترهای کنترلی مجاز نیستند؛ `.` و `..` و نقطه در پایان نام مجاز نیست).
   - رمز عبور: حداقل ۸ و حداکثر ۲۵۶ نویسه؛ تکرار آن را در فیلد تأیید وارد کنید.
   - توضیح: اختیاری، حداکثر ۲۵۶ نویسه.
   - گزینه‌ی «افزودن به گروه Remote Desktop Users» را **فقط** اگر آزمون ورود از راه دور
     لازم است تیک بزنید. گزینه‌ای برای Administrators وجود ندارد و API هم آن را نمی‌پذیرد.
3. «ساخت حساب» را بزنید. پس از موفقیت، جدول از **بک‌اند** دوباره خوانده می‌شود؛ SID واقعی،
   وضعیت فعال، نوع حساب، گروه‌ها و شناسه‌ی نشست‌ها نمایش داده می‌شوند.
4. همین کار را برای `NPTest_user2` تکرار کنید.

### بررسی مستقل (اختیاری)

در PowerShell **خود میزبان** (نه از طریق مرورگر) می‌توانید تأیید کنید:

```powershell
Get-LocalUser NPTest_user1, NPTest_user2 | Select-Object Name, Enabled, SID
Get-LocalGroupMember 'Remote Desktop Users'
```

### معادل API

```http
GET    /api/v1/admin/hosts/{hostId}/windows-accounts
POST   /api/v1/admin/hosts/{hostId}/windows-accounts
DELETE /api/v1/admin/hosts/{hostId}/windows-accounts/{sid}
PATCH  /api/v1/admin/hosts/{hostId}/windows-accounts/{sid}
```

- مجوز: خواندن با `hosts.read`؛ ساخت/حذف/تغییر با `users.write` (صفحه در UI با `hosts.read` باز
  می‌شود و کنترل‌های تغییر بدون `users.write` غیرفعال/پنهان‌اند).
- درخواست‌های تغییر نیازمند هدر CSRF (`x-csrf-token` از کوکی `np_csrf`) هستند.
- بدنه‌ی ساخت: `{ "username", "password", "description"?, "rdp": false }`
- بدنه‌ی PATCH: دقیقاً یکی از `{ "enabled": true|false }` یا `{ "rdp": true|false }`.

پاسخ ساخت هرگز رمز عبور را برنمی‌گرداند؛ audit فقط `username`، `sid` و `rdp` را ثبت می‌کند.

---

## ۲. کشف حساب‌ها و نشست‌ها در NetPlus

مسیر: **مدیریت → مدیریت چند کاربره** (`/admin/multi-user`)

1. میزبان را انتخاب کنید.
2. «اسکن کاربران» را بزنید. این کار `POST /api/v1/admin/hosts/:id/users/discover`
   را صدا می‌زند و گزارش CIM/WTS را با کد `host.users_discovered` ثبت می‌کند
   (فقط تعداد/پرچم‌ها؛ فهرست حساب‌ها در audit ذخیره نمی‌شود).
3. برای هر حساب بررسی کنید:
   - SID واقعی (هویت اصلی؛ نام فقط برچسب است).
   - `accountType` برابر `local` برای دو حساب آزمایشی.
   - `enabled` و `remoteSessionEligible` (برای حساب انسانی فعال معمولاً `unknown` است).
   - `sessionIds` مربوط به نشست کنسول یا نشست جدید.

### ثبت شناسه‌ی نشست‌ها

روی میزبان:

```powershell
query user
qwinsta
```

- `query user` کاربر و شناسه‌ی نشست (Session ID) را نشان می‌دهد.
- `qwinsta` وضعیت (Active/Disconnected/Listen) را نشان می‌دهد.
- شناسه‌ی ۰ نشست سرویس‌هاست و نشست کاربر نیست.
- در Windows 11 Pro تنها **یک** نشست تعاملی فعال هم‌زمان وجود دارد. ورود کاربر دوم
  معمولاً نشست اول را disconnect می‌کند یا ورود را رد می‌کند؛ این یعنی «دو حساب» را
  نباید «دو نشست مستقل» تفسیر کرد.

---

## ۳. اتصال هویت ویندوزی به کاربر NetPlus

هر SID دقیقاً به یک کاربر NetPlus متصل می‌شود. اتصال دستی از API مدیریتی انجام می‌شود
(در نسخه‌ی فعلی UI اختصاصی برای این اتصال وجود ندارد؛ صفحه‌ی چند‌کاربره فقط SID را
نمایش می‌دهد و برنامه‌های مجاز کاربر متصل را می‌خواند).

```http
POST /api/v1/admin/users/{netplusUserId}/windows-identity
Content-Type: application/json
x-csrf-token: <np_csrf>

{
  "sid": "S-1-5-21-...-1001",
  "username": "NPTest_user1",
  "domain": "HOST-01",
  "disabled": false
}
```

- مجوز: `users.write` + CSRF.
- SID تکراری برای کاربر دیگر → `409 WINDOWS_SID_ALREADY_LINKED`.
- بررسی وضعیت: `GET /api/v1/admin/users/{netplusUserId}/windows-identity`
- حذف اتصال: `DELETE /api/v1/admin/users/{netplusUserId}/windows-identity`
- اگر ورود ویندوزی (`POST /api/v1/auth/windows`) فعال باشد، فقط SID متصل به یک کاربر
  فعال و بدون MFA اجازه‌ی ورود می‌گیرد؛ رمز ویندوز ذخیره نمی‌شود.

> کشف حساب، احراز هویت نیست. یک حساب کشف‌شده تا زمانی که به کاربر NetPlus، نقش،
> تخصیص برنامه و بلیت امضاشده متصل نشود، هیچ دسترسی‌ای ندارد.

---

## ۴. Worker، IPC و مالکیت نشست

پس از ورود و ایجاد نشست، این موارد را ثبت کنید (مقادیر واقعی، نه نمونه):

| مورد | محل مشاهده | انتظار |
|---|---|---|
| Session ID کاربر | `query user` / discovery | عدد نشست همان کاربر |
| Worker health | صفحه‌ی چند‌کاربره / `sessions.metadata` | `ready` یا وضعیت واقعی، نه ادعای ساختگی |
| مالکیت SID نشست | `sessions.windows_sid` | برابر SID همان کاربر |
| IPC | لاگ supervisor/worker | handshake متقابل HMAC، فریم‌های MAC‌شده |
| Cross-session attach | `POST /portal/windows/sessions/{id}/attach` با کاربر دیگر | رد شدن (۴۰۳/۴۰۹) |

جزئیات معماری و آزمون‌های IPC در `docs/competitive/parity/desktop/MULTI_USER_SESSION_BROKER.md`،
`MULTI_USER_E2E_TESTS.md` و `IPC_SECURITY_TESTS.md` آمده است.

### آزمون رد دسترسی بین کاربران

1. با کاربر NetPlus متناظر `NPTest_user1` وارد شوید و یک نشست بسازید.
2. شناسه‌ی نشست را یادداشت کنید.
3. با کاربر NetPlus دوم (`NPTest_user2`) وارد شوید.
4. تلاش کنید نشست اول را attach یا کنترل کنید.
5. انتظار: رد با خطای مالکیت SID؛ نه نمایش فریم، نه ورودی، نه پایان دادن به نشست.
6. خروجی واقعی (کد خطا + زمان) را ثبت کنید. اگر رد نشد، آزمایش **FAIL** است و باید
   به‌عنوان نقص امنیتی گزارش شود.

---

## ۵. جمع‌آوری شواهد

حداقل شواهد لازم برای یک گزارش قابل قبول:

```powershell
# 1) واقعیت حساب‌ها
Get-LocalUser NPTest_user1, NPTest_user2 | Select-Object Name, Enabled, SID

# 2) عضویت گروه (نباید Administrators باشد)
Get-LocalGroupMember 'Administrators'
Get-LocalGroupMember 'Remote Desktop Users'

# 3) نشست‌ها
query user
qwinsta
```

```powershell
# 4) آزمون خودکار API/UI (FakeAgent؛ بدون لمس ویندوز)
pnpm exec vitest run tests/integration/windows-accounts.test.ts

# 5) آزمون واقعی حساب محلی (فقط آزمایشگاه؛ وقتی ارتقایافته نیست فقط BLOCKED_PRIVILEGE را بررسی می‌کند)
$env:NETPLUS_WINDOWS_ACCOUNTS = "1"
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/windows-accounts.test.ts
```

- خروجی تست‌ها، نسخه‌ی commit و تاریخ را ذخیره کنید.
- از صفحه‌ی «حساب‌های ویندوز» و بنر وضعیت (ارتقایافته/مسدود) اسکرین‌شات بگیرید.
- شواهد را در پوشه‌ی محلی/گیت‌ایگنور نگه دارید؛ فایل‌های موقت competitive/evidence را
  بدون تصمیم مالک مخزن commit نکنید.

---

## ۶. یک یا دو نشست؟ مرز واقعی

| محیط | ظرفیت | نتیجه |
|---|---|---|
| Windows 11 Pro (Client) | ۱ نشست تعاملی | دو حساب ≠ دو نشست. **دو‌کاربره PASS ممکن نیست.** |
| Windows Server + RDS Session Host + CAL | چند نشست | نیازمند CAL معتبر؛ grace محیط ارزیابی، تولیدی نیست. |
| دو VM مستقل | دو محیط جدا | جداسازی واقعی در سطح ماشین؛ هر VM یک NetPlus host. |

- قابلیت گزارش‌شده باید `independentSessionSupport=no` و `concurrentSessionCapacity=1`
  را برای Client نشان دهد.
- ساخت دو حساب فقط **مدیریت حساب محلی** را اثبات می‌کند؛ نه اجرای هم‌زمان دو نشست،
  نه RDS، نه جداسازی OS.
- برای PASS چند‌کاربره: دو کاربر واقعی، دو نشست مستقل، دو مرورگر و آزمون‌های رد دسترسی
  متقابل روی Windows Server/licensed RDS یا دو VM.

---

## ۷. پاک‌سازی

1. در صفحه‌ی «حساب‌های ویندوز»، حساب آزمایشی را انتخاب و «حذف» را بزنید.
2. در پنجره‌ی تأیید، **نام کاربری را دقیقاً تایپ کنید**؛ دکمه‌ی حذف تا تطابق کامل فعال نیست.
3. پس از موفقیت، جدول از بک‌اند تازه می‌شود؛ نبودن حساب را تأیید کنید.
4. اگر حساب نشست فعال/قطع‌شده دارد، حذف با `ACCOUNT_HAS_SESSION` رد می‌شود. ابتدا
   نشست را logoff کنید (خروج کاربر)، سپس حذف کنید.
5. اتصال هویت NetPlus را با `DELETE /api/v1/admin/users/{id}/windows-identity` بردارید.
6. در صورت نیاز، کاربران NetPlus آزمایشی و نقش/تخصیص‌های آن‌ها را هم پاک کنید.

### حساب‌های محافظت‌شده (حذف/تغییر مجاز نیست)

- کاربر جاری عامل (`CURRENT_USER`)
- `S-1-5-18`، `S-1-5-19`، `S-1-5-20` (System/LocalService/NetworkService)
- Administrator داخلی (RID 500) و Guest داخلی (RID 501)
- گروه‌های داخلی `S-1-5-32-*`

این محافظت بر اساس SID است، نه نام محلی‌شده.

---

## ۸. عیب‌یابی

| کد | معنا | اقدام |
|---|---|---|
| `BLOCKED_PRIVILEGE` | عامل ارتقایافته نیست | عامل را با Run as administrator یا سرویس Administrator اجرا و صفحه را تازه کنید |
| `ACCOUNT_EXISTS` | نام حساب محلی تکراری است | نام دیگری انتخاب کنید؛ حساب قبلی را حذف/تغییر نام دهید |
| `INVALID_USERNAME` | نام با قواعد SAM نمی‌خواند | ۱..۲۰ نویسه، بدون نویسه‌های ممنوع، بدون نقطه/فاصله در پایان |
| `INVALID_PASSWORD` | طول رمز خارج از ۸..۲۵۶ است | رمز معتبر وارد کنید |
| `PASSWORD_REJECTED` | سیاست رمز ویندوز رد کرد | رمز قوی‌تر (طول/پیچیدگی/تاریخچه) انتخاب کنید |
| `RDP_GROUP_FAILED` | عضویت Remote Desktop Users ناموفق بود | گروه/سرویس را بررسی کنید؛ حساب نیمه‌کاره rollback می‌شود |
| `PROTECTED_ACCOUNT` | حساب محافظت‌شده است | از UI/API حذف یا تغییر ندهید |
| `ACCOUNT_HAS_SESSION` | حساب نشست دارد | ابتدا logoff، سپس حذف |
| `HOST_OFFLINE` | عامل متصل نیست | اتصال عامل را بررسی کنید |
| `CSRF_INVALID` | هدر CSRF غایب/نادرست | از UI یا هدر `x-csrf-token` استفاده کنید |

خطاهای NetAPI با کد عددی امن در پیام عامل گزارش می‌شوند؛ رمز عبور هرگز در پیام خطا،
لاگ، audit یا پاسخ API ظاهر نمی‌شود.

---

## ۹. ناگفته‌ها و محدودیت‌ها

- این قابلیت **مدیریت حساب محلی SAM** است؛ مدیریت کاربر دامنه/Entra، گروه‌های دامنه،
  GPO، Kerberos و RDS CAL را انجام نمی‌دهد.
- عضویت Administrators از این مسیر قابل اعمال نیست؛ این یک محدودیت عمدی امنیتی است.
- ساخت حساب، نشست RDS یا CAL نمی‌سازد و محدودیت تک‌نشستی Client را دور نمی‌زند.
- «حذف» حساب ویندوز، پروفایل کاربر (`C:\Users\...`) و داده‌های او را حذف نمی‌کند؛
  در صورت نیاز، پاک‌سازی پروفایل جداگانه و با تأیید مالک انجام شود.
- تست خودکار Windows opt-in فقط روی آزمایشگاه مجاز است و در CI پیش‌فرض اجرا نمی‌شود.
- برای جزئیات مرزهای چند‌کاربره: `docs/competitive/parity/desktop/MULTI_USER_LIMITATIONS.md`
  و `MULTI_USER_LAB_ACCEPTANCE_PLAN.md`.
