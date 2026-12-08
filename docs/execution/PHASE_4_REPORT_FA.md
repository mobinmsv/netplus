# گزارش Phase 4 — Multi-user, Farm, HA و Performance (۲۰۲۶-۱۲-۰۹)

**حکم: Phase 4 acceptance gate = NOT PASSED.**
Gate B (Phase 3) هم پاس نشده و Phase 2 نیز incomplete است. در این پاس فقط
کارهای مستقل و قابل‌اندازه‌گیری انجام شد: benchmark واقعی input→display،
تصمیم مستند VM-per-app، تحلیل split-brain، و audit صادقانهٔ parity.

## ۱. راستی‌آزمایی Gate B / Phase 3

Gate B **NOT PASSED** است: Windows worker/isolation، MSI/clean-VM matrix،
trusted signing و real MSI apply/rollback کامل نیستند. بستهٔ Phase 3 یک
unsigned pre-release candidate است، نه Stable.

## ۲. S4.1 — Multi-user RDS with CAL — BLOCKED

- VM ارزیابی Server 2022 و دو RDP session در grace وجود دارد؛ اما **NetPlus
  agent روی Server اجرا نشده** و CAL/broker/لایسنس production وجود ندارد.
- هیچ session چندکاربرهٔ NetPlus، resource accounting یا CAL behavior واقعی
  تست نشده. ادعای multi-user RDS نمی‌شود.
- `ENF-009/REF-016/COMP-004` باز می‌مانند.

## ۳. S4.2 — Two-node Farm / HA — BLOCKED

- `AgentHub`، session socket، observer و shadow registryها process-local‌اند.
  دو instance ساده sessionها را share نمی‌کنند و می‌توانند duplicate launch
  یا split-brain بسازند.
- تحلیل و پیش‌نیازها: `docs/HA_DECISION.md` (lease/fencing، routing، shared
  state، draining، failure matrix).
- هیچ two-node deployment/failover اجرا نشد؛ SES-010/OPS-006/REF-009 باز.

## ۴. S4.3 — VM-per-app — DEFERRED (تصمیم فنی)

- تصمیم: فعلاً VM-per-app پیاده نشود؛ ابتدا per-user worker + WDAC/AppLocker +
  RDS. دلیل: RAM 8GB، نبود nested virtualization/VM لایسنس‌شده، محدودیت
  snapshot در VM ارزیابی و هزینهٔ عملیاتی.
- threat model/cost/alternatives: `docs/VM_PER_APP_DECISION.md`.
- ENF-010 BLOCKED/DEFERRED.

## ۵. S4.4 — Input-to-photon benchmark — IN_PROGRESS (NetPlus-only slice)

Harness واقعی: marker WinForms + F9 + نمونه‌برداری canvas؛ ۲۰ نمونه، same host،
headless Chrome، بدون network shaping.

| Codec | Samples/failures | P50 | P95 | P99 |
|---|---:|---:|---:|---:|
| JPEG (HTTP WS) | 20 / 0 | **106.6 ms** | **136.6 ms** | 137.6 ms |
| H.264/WebCodecs (HTTPS WS) | 19 / 1 | **448.9 ms** | **595.9 ms** | 595.9 ms |

- این **input→software display** است، نه photon/camera و نه RDP/TSplus.
- H.264 پهنای باند کمتری دارد (~33 KB/s vs ~210 KB/s) اما روی این هاست latency
  بدتری دارد؛ برچسب H.264 به‌معنای سریع‌تر بودن نیست.
- شواهد: `docs/PERFORMANCE_BENCHMARKS_2026-12-09.md`،
  `scripts/bench/input-latency.mjs`، `apps/host-agent/native/latency-marker/`.
- **باقی:** camera/photon، shaped/WAN، multi-user، RDP/TSplus baseline؛
  P99 با ۲۰ نمونه فقط indicative است.

## ۶. S4.5 — WebRTC/codec benchmark — IN_PROGRESS/PARTIAL

- H.264 vs JPEG encoder/transport benchmark موجود است:
  - libx264 48.7 fps vs h264_mf 4.9 fps در micro-benchmark؛
  - H.264 ~33 KB/s vs JPEG ~210 KB/s؛
  - input latency: JPEG بهتر.
- **WebRTC VP8:** product bridge هنوز frame قابل‌decode در Chrome واقعی تحویل
  نداده؛ TURN/WAN، packet-loss، reconnection و cross-browser matrix وجود ندارد.
- PERF-003 از BLOCKED به IN_PROGRESS با شاهد جزئی تغییر کرد؛ WebRTC همچنان
  BLOCKED است.

## ۷. S4.6 — TSplus runtime analysis — BLOCKED

- هیچ TSplus runtime مجاز/نصب‌شده در این پاس وجود ندارد؛ فقط docs/static
  metadata. هیچ screenshot/benchmark/parity ادعا نمی‌شود.
- روش آینده و محدودیت: `docs/TSPLUS_RUNTIME_STATUS_FA.md`.
- REF-004/REF-019 BLOCKED.

## ۸. S4.7 — Parity audit — VERIFIED (audit، نه parity)

- `docs/PARITY_AUDIT_2026-12-09.md`: ۱۲۹ ردیف، ۲۰ VERIFIED / ۴۷ TESTED /
  ۲۷ IMPLEMENTED / ۲۳ IN_PROGRESS / ۱۰ BLOCKED / ۱ DISCOVERED / ۱ N/A؛
  verified-or-tested **۵۱.۹٪** پوشش شواهد، نه parity.
- verified/partial/unavailable/out-of-scope جدا شده‌اند.
- هیچ ادعای TSplus-parity یا RDP هم‌ارز وجود ندارد.

## ۹. Gate

| معیار | نتیجه |
|---|---|
| Multi-user RDS/CAL | **BLOCKED** |
| Two-node HA / no split-brain | **BLOCKED** |
| VM-per-app | **DEFERRED** |
| Input-to-display benchmark | NetPlus-only slice؛ photon/RDP/TSplus **BLOCKED** |
| WebRTC codec benchmark | PARTIAL؛ VP8/TURN **BLOCKED** |
| TSplus runtime | **BLOCKED** |
| Parity audit | VERIFIED as an audit only |

**Phase 4: NOT PASSED.** هیچ ادعای multi-user/HA/parity/performance superiority
وجود ندارد.

## ۱۰. Deliverables / commit

- Benchmark: `scripts/bench/input-latency.mjs`,
  `scripts/bench/build-latency-marker.ps1`,
  `apps/host-agent/native/latency-marker/LatencyMarker.cs`
- Reports: `docs/PERFORMANCE_BENCHMARKS_2026-12-09.md`,
  `docs/VM_PER_APP_DECISION.md`, `docs/HA_DECISION.md`,
  `docs/TSPLUS_RUNTIME_STATUS_FA.md`, `docs/PARITY_AUDIT_2026-12-09.md`
- Matrix PERF-002/PERF-003 به‌روزرسانی و بازتولید شد.
- commit پس از این گزارش ثبت می‌شود.

## ۱۱. قدم بعدی

1. حل Gate B/Phase 2 (worker/clean VM/signing) قبل از هر HA/RDS.
2. برای S4.2: Postgres lease/fencing/routing + failure-injection harness.
3. برای S4.4: shaped network/WAN/multi-user و در صورت امکان camera/photon.
4. TSplus runtime فقط در محیط مجاز.
