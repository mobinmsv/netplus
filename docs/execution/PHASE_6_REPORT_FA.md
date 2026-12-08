# گزارش Phase 6 — امنیت سازمانی و هویت (۲۰۲۶-۱۲-۰۹)

**حکم: Gate C = NOT PASSED.**
پیش از هر تغییری، کارهای امنیتی قبلی بازبینی شد: `docs/INDEPENDENT_SECURITY_AUDIT.md`،
`docs/SECURITY_FINDINGS.md`، `docs/THREAT_MODEL.md`، trusted devices، OIDC/LDAP،
Defender/Firewall posture و session shadowing. یافته‌های Critical/High قدیمی
پنهان نشده‌اند؛ هر کدام یا بسته شده‌اند یا صریحاً **release-blocking** علامت
خورده‌اند.

## ۱. S6.1 — AD و Entra ID — IN_PROGRESS / REAL TENANT BLOCKED

### آنچه واقعی و تست‌شده است

- OIDC عمومی (Authorization Code + PKCE، discovery/JWKS، state/nonce،
  issuer/audience/expiry/signature) با mock OP محلی: **۱۰ تست**.
- LDAP/AD simple bind با fake directory client: **۵ integration + ۴۳ unit**
  (adapter/filter/config) شامل TLS policy، escaped filter، group-to-role map،
  JIT و refusal برای disabled/suspended.
- Account linking با `(issuer, subject)` و verified email؛ محافظت از آخرین
  روش ورود؛ revoke نشست/credential در suspend/reset.
- مستندات: `docs/OIDC_SSO.md`، `docs/LDAP_AD.md`، `docs/ENTRA_ID.md`.

### آنچه BLOCKED است

- **هیچ Entra test tenant یا AD test domain واقعی وجود ندارد.** Acceptance
  واقعی انجام نشده.
- Group synchronization، SCIM، nested/primary AD groups، Entra-specific claim
  profile، IdP-initiated/back-channel logout و deprovisioning خودکار پیاده
  نشده‌اند. SAML و Kerberos/WIA هم absent هستند.
- بنابراین AUTH-009/REF-011 فقط **IN_PROGRESS** است؛ نه VERIFIED.

## ۲. S6.2 — Trusted devices و Step-up — IN_PROGRESS / HIGH FINDING OPEN

### آنچه واقعی و تست‌شده است

- Trusted browser: کلید ECDSA P-256 غیرقابل‌استخراج + کوکی HttpOnly، چالش
  یک‌بارمصرف ۶۰ ثانیه‌ای، policy، revoke فوری، UA/expiry fallback، سقف دستگاه،
  audit و assurance matrix.
- `/auth/reauth` با password و (در صورت فعال بودن) TOTP، `reauth_at` و
  `requireRecentAuth`؛ trusted-device registration فقط در assurance
  `multi_factor` و HTTPS.
- تست‌ها: **۲۴ unit** trusted devices + integrationهای auth/trusted devices.

### یافتهٔ باز

- **F-020 / F6-01 / V-02 (High):** `reauth_at` هنگام login هم ست می‌شود؛
  یعنی «recent auth» در عمل سن نشست است، نه یک step-up تازه. یک نشست
  single-factor تازه یا کوکی دزدیده‌شده می‌تواند passkey/recovery/TOTP
  بسازد؛ سپس نشست passkey به‌عنوان `multi_factor` برچسب می‌خورد.
- وضعیت: **OPEN / RELEASE-BLOCKING**. تا اصلاح کامل (step-up واقعی + UI
  reauth + تست federated session) هیچ ادعای MFA-gated credential enrollment
  یا release امن مجاز نیست.

## ۳. S6.3 — Defender و Firewall — READ-ONLY / NO ENFORCEMENT

اجرای `scripts/security/audit-security-posture.ps1` روی هاست مجاز:

- Defender: real-time، behavior، tamper protection و NIS روشن؛ signature
  version `1.463.566.0` و age ۶ روز؛ CFA/NP/ASR به‌عنوان protected ادعا
  نمی‌شود.
- Firewall: هر سه profile فعال؛ **logging خاموش**؛ قوانین دموی NetPlus روی
  8080/8082 با profile `Any`؛ هیچ enforcement/scheduler/alerting وجود ندارد.
- `scripts/windows/netplus-firewall-policy.ps1` تنها مسیر mutation است
  (Plan/Apply/Rollback با elevation صریح و `-Execute`)؛ در این پاس اجرا نشد.
- هیچ protectionی برای سازگاری محصول خاموش نشد.
- **BLOCKED:** EDR vendor adapter/tenant/detection، GPO/scheduler، fleet
  collection و ransomware guarantee.

## ۴. S6.4 — CVE، SBOM و تست نفوذ — INTERNAL DONE / PENETRATION BLOCKED

| بررسی | نتیجه |
|---|---|
| `pnpm audit --prod` | **۰ high، ۰ critical، ۱ moderate** در ۲۶۱ entry |
| OSV روی SBOM | **۰ high، ۰ critical، ۱ moderate** در ۱۹۳ component |
| SBOM freshness | **PASS** (193 components) |
| تست‌های امنیتی هدفمند | **۹۸ passed / ۸ فایل** (OIDC/LDAP/trusted devices/posture) |
| Shadowing consent | **۱۲ passed** |
| Full suite | **798 passed + 3 skipped / 98 files، 0 failed** (456.84 s) |

Moderate: `i18next@25.10.10` از طریق `@cubone/react-file-manager@1.37.0`،
GHSA-6jcc-5g8w-32mx / CVE-2026-63402. precondition آن
(`addResourceBundle` با deep+overwrite از ورودی مهاجم) در NetPlus استفاده
نمی‌شود؛ با این حال upgrade/replace قبل از GA لازم است و به‌عنوان waiver
پذیرفته نشده.

Internal review شامل authentication، authorization، session isolation، API،
WebSocket، file transfer، input validation، secrets و threat model در
`docs/PHASE6_INTERNAL_SECURITY_REVIEW.md` ثبت شد. **Pentest مستقل انجام
نشده و outstanding است.**

### یافته‌های Critical/High

- **F-001 (Critical، OPEN/BLOCKED):** OS-level isolation وجود ندارد؛
  app-only capture مرز امنیتی نیست.
- **F-020/F6-01 (High، OPEN/RELEASE-BLOCKING):** step-up واقعی نیست.
- **F-003 (High، BLOCKED):** TLS خارج از محصول است.
- **F-004 (High، PARTIAL):** capture مرز امنیتی نیست.
- **F-008 (Medium/MITIGATED):** اسکن CI هست؛ pentest مستقل نیست.
- **F-019 (Medium، OPEN):** revoke ادمین کاملاً atomic نیست.

## ۵. S6.5 — Session shadowing consent — VERIFIED (single-instance)

- پیش از این، ناظر بلافاصله attach می‌شد و owner فقط notice می‌گرفت.
- اکنون: ناظر با ticket وصل می‌شود اما **هیچ ready/status/frame** نمی‌گیرد؛
  owner روی سوکت خودش `shadow.request` می‌بیند و approve/deny می‌دهد
  (`shadow.consent`). فقط پس از approve، سوکت attach و frame ارسال می‌شود.
  deny/timeout با close code 4008 پایان می‌یابد.
- migration `022_observer_consent.sql`، `consent_at`/`consent_by_user_id`،
  auditهای `session.shadow_approved`/`denied`/`started`/`ended`.
- owner می‌تواند هر لحظه `shadow.stop` بزند؛ owner disconnect/expiry هم پایان
  می‌دهد. ناظر read-only است و input/clipboard/window/quality رد و audit
  می‌شود.
- تست‌ها: **۱۲ passed** شامل «هیچ frame قبل از consent»، approve، deny،
  replay، stop، disconnect و expiry.
- مستند: `docs/SESSION_SHADOWING_CONSENT.md`.
- محدودیت: registry/consent timerها process-local هستند؛ HA/shared observer
  registry و recording ناظر وجود ندارد.

## ۶. Gate C

| معیار | نتیجه |
|---|---|
| Identity architecture verified | generic OIDC/LDAP تست‌شده؛ real AD/Entra **BLOCKED** |
| Security controls tested | internal: yes؛ independent pentest: **NO** |
| Threat model documented | بله (`docs/THREAT_MODEL.md` + audit) |
| Critical/high resolved or release-blocking | F-001/F-020/etc صریحاً release-blocking |
| Load/soak evidence | **BLOCKED** (no licensed RDS/multi-user) |
| Accessibility | 5 + 1 gated; 15-route axe sweep؛ physical screen reader absent |
| Media/device decisions | Phase 5 gate **NOT PASSED** |
| Parity audit | 129 rows، 52.7% evidence coverage؛ not parity |

**Gate C: NOT PASSED.**

## ۷. آنچه عمداً انجام نشد

- هیچ ادعای REAL Entra/AD acceptance، SCIM، nested groups یا deprovisioning
  خودکار.
- هیچ ادعای EDR/ransomware/firewall enforcement.
- هیچ ادعای step-up کامل یا MFA-gated credential enrollment.
- هیچ ادعای independent pentest، load/soak، multi-user RDS یا GA.
- هیچ protection سیستمی برای «کار کردن محصول» خاموش/دور زده نشد.

## ۸. تست و commit

- Full suite: **798 passed + 3 skipped / 98 files، 0 failed** (`pnpm test`، 456.84 s، 2026-12-09).
- `pnpm typecheck` و `pnpm build`: green.
- Targeted: 38 (audio/TURN/media/shadow) + 98 (identity/security) = 136.
- Commit: `7209f41` (Phase 6)؛ اصلاحات ریویو Phase 5 در `37a4ad7` و `ed78082`.
- گزارش انگلیسی داخلی: `docs/PHASE6_INTERNAL_SECURITY_REVIEW.md`.
- راهنمای Entra: `docs/ENTRA_ID.md`.

## ۹. قدم بعدی

1. F-020 را با step-up واقعی (step_up_at + UI reauth + federated test) ببندید.
2. Entra test tenant + AD test domain؛ group/SCIM/offboarding را واقعی تست کنید.
3. Pentest مستقل و load/soak روی RDS لایسنس‌شده.
4. F-001 (OS isolation) و F-019 (atomic revoke) را قبل از GA ببندید یا
   پذیرش رسمی ثبت کنید.
5. dependency moderate را upgrade/replace کنید.
