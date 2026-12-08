# گزارش Phase 3 — Packaging, Updates & Operations (۲۰۲۶-۱۲-۰۹)

**حکم: Gate B = NOT PASSED.**
Phase 2 نیز پاس نشده است (service/worker، WDAC، credential vault، clean VM/مulti-user).
در این پاس فقط updater/بستهٔ انتشار/عملیاتِ قابل‌اثبات تکمیل و مستند شد؛
هیچ بستهٔ ناامن اجرا نشد.

## ۱. راستی‌آزمایی Phase 2

| مورد | وضعیت |
|---|---|
| S2.1 Session-0 service/worker | فقط `worker-protocol` (۵/۵)؛ سرویس/worker واقعی نه |
| S2.2 AppContainer/Job | AppContainer ۵/۵، isolation ۶/۶؛ WDAC ندارد، OpenInputDesktop باز، AppLocker فقط lab |
| S2.3 Credential vault/accounts | BLOCKED |
| S2.4 MSI/service lifecycle | BLOCKED؛ MSI فعلی `NotSigned`/قدیمی |
| S2.5 Server/RDS | PARTIAL؛ Windows 11 client فقط |
| S2.6 Clean VM | BLOCKED |

**Phase 2 gate: NOT PASSED.** بنابراین Gate B از نظر ترتیب برنامه نیز
پیش‌نیاز کامل ندارد.

## ۲. S3.1 — Secure staged updater

**وضعیت: IN_PROGRESS — verifier/staging/apply core قابل‌اثبات؛ real MSI apply BLOCKED.**

- Manifest امضاشده با Ed25519، canonical JSON، domain separation، key ring و
  revocation؛ کلید update جدا از control-plane/host key.
- تست‌ها: **۱۰۵ passed**:
  - `update-manifest` ۲۶
  - `agent-updater` ۱۳
  - `agent-update-apply` ۳۸
  - `updates` integration ۱۷
  - `sign-update-script` ۳٬ `update-keys` ۳٬ `electron-updater` ۵
- پوشش: tamper/duplicate key، expired/not-yet-valid، unknown/revoked key،
  wrong product/channel/platform/arch، version floor/anti-downgrade، artifact
  size/hash mismatch، interrupted download، staged marker، stale staged version،
  apply lock/crash state، installer failure/reboot code، rollback core.
- **BLOCKED:** اجرای واقعی `msiexec`/سرویس/restart و restore نسخهٔ قبلی روی هاست
  (نیاز به InstallerRunner/ServiceController واقعی، trusted signing و clean VM).
  هیچ بستهٔ unverified اجرا نشد.
- تفکیک صریح: Ed25519 ephemeral/test key ≠ production identity؛ Authenticode
  lab = `SIGNED_UNTRUSTED_LAB`، نه production.

## ۳. S3.2 — Release bundle / SBOM / checksums

**وضعیت: VERIFIED برای bundle و checksum؛ unsigned/قابل‌انتشار نیست.**

- بستهٔ جدید:
  `release/netplus-0.1.0-pre-219ce38cb72a-20261208T210919Z-phase3-2026-12-09`
- ۳۵۳٬۱۲۴٬۷۲۹ بایت، ۶۳ فایل؛ `sha256sum -c checksums.sha256` →
  **exit 0، ۶۲ OK**.
- شامل: API/web/host-agent build، installers، Electron artifacts، SBOM
  (۱۹۳ component)، dependency/license inventory، lockfile، audit result و
  known limitations.
- Audit: **1 moderate** (بدون high/critical)؛ status `VULNERABILITIES_REPORTED`
  و triage باز است.
- **Blockers:** unsigned (بدون Authenticode)، Electron artifact قدیمی‌تر از
  source، clean-VM installer matrix اجرا نشده، stable-release blocker.
- Reproducibility: manifest/checksums مشخص است، اما build timestamp/Electron
  artifactها bit-for-bit reproducible نیستند.

## ۴. S3.3 — Upgrade / repair / uninstall / rollback

**وضعیت: PARTIAL/BLOCKED.**

- شواهد قبلی: MSI lifecycle روی Windows Server 2022 **Eval** (install 0.1.0،
  reboot، upgrade 0.1.1، repair، uninstall) با `ok=true`؛ اما clean lifecycle
  روی payload فعلی/امضاشده نیست و clean-VM-image نیست.
- apply/rollback core با ۳۸ تست شبیه‌سازی‌شده (installer/service fake) پاس شد؛
  **real MSI apply/rollback اجرا نشده**.
- matrix کامل fresh/interrupted/failed/repair/uninstall/config/data/service
  recovery روی clean Windows در دسترس نیست؛ **BLOCKED**.

## ۵. S3.4 — Operations

**وضعیت: VERIFIED برای بخش قابل‌اجرا.**

- `/health`: `status=ok`, `database=ok`, `agentsOnline=1`.
- `/metrics`: Prometheus aggregate، loopback-only یا `METRICS_TOKEN`؛ بدون
  identifier/secret.
- Backup DB رمزنگاری‌شده + restore drill (1|4|262|21)؛ config backup/restore
  با hash برابر؛ retention در اسکریپت‌ها.
- Alerts/SMTP/webhook: `docs/NOTIFICATIONS.md`؛ SMTP sink فقط dev.
- Log secret scan: هیچ `SESSION_SECRET`/private key/`np_csrf`/Bearer در
  `.data/phase7-demo/*.log` پیدا نشد.
- Runbook: `docs/OPERATIONS_RUNBOOK.md` (health، backup، alerts، update،
  incident، resource limits).
- **BLOCKED:** پذیرش واقعی SMTP/webhook، clean-VM service recovery و trusted
  release؛ resource limits مستند اما load/soak multi-user نشده.

## ۶. Gate B

| معیار | نتیجه |
|---|---|
| Windows worker/isolation | **NOT PASSED** (Phase 2) |
| MSI lifecycle | **BLOCKED** (clean VM/trusted payload) |
| Update staging/rollback | staging/apply core VERIFIED؛ real MSI apply BLOCKED |
| Backup/restore | VERIFIED |
| Operational recovery | runbook/health/backup VERIFIED؛ clean-VM recovery BLOCKED |

**Gate B: NOT PASSED.** بستهٔ جدید یک **unsigned pre-release candidate** است،
نه Stable/GA.

## ۷. Commitها و next

- گزارش/runbook/ledger پس از این پاس commit می‌شوند.
- قدم بعدی: trusted code-signing، clean-VM MSI matrix، real InstallerRunner/
  service adapter، سپس Gate B.
- تا آن زمان هیچ ادعای stable packaging/update وجود ندارد.
