# TSplus benchmark matrix

**Status:** NetPlus-only baseline recorded; the TSplus column is **not measured**. No cell in this matrix supports a superiority claim yet.

## Environment

| Item | Value |
|---|---|
| Host | Windows 11 Pro build 22000, 7.9 GB RAM, 2 vCPU lab VM available |
| NetPlus baseline | RC2 `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` |
| TSplus | not installed/authorized in this cycle; trial baseline blocked by RAM/VM |
| Browser | Chrome (current stable) |
| Network | same host / LAN; HTTPS for WebCodecs |
| Measurement | page-side software-display clock for NetPlus; TSplus methodology must match |

## Workloads

| # | Workload | Metrics | NetPlus | TSplus | Harness | State |
|---:|---|---|---|---|---|---|
| 1 | Static desktop | FPS, bandwidth, CPU | Character Map baseline | — | `scripts/bench/input-latency.mjs`, session metrics | PARTIAL |
| 2 | Rapid window movement | latency P50/P95, FPS | not run | — | session metrics | NOT_RUN |
| 3 | Browser browsing | latency, bandwidth, CPU | not run | — | browser workload script (to build) | NOT_RUN |
| 4 | Large document editing | latency, bandwidth | not run | — | Office/word processor (E3) | NOT_RUN |
| 5 | Spreadsheet interaction | latency, CPU | not run | — | Office (E3) | NOT_RUN |
| 6 | Video playback | FPS, dropped frames, bandwidth | not run | — | video sample | NOT_RUN |
| 7 | Large file transfer | throughput, integrity | file-transfer tests only | — | `tests/integration/file-transfer.test.ts` | PARTIAL |
| 8 | Multiple concurrent apps | RAM, CPU, FPS | not run | — | multi-app session script | NOT_RUN |
| 9 | Reconnection after interruption | reconnect time, frame resume | WS reconnect test | — | `tests/integration` + harness | PARTIAL |
| 10 | Long-duration session | stability, leaks | 2-minute health soak only | — | soak harness | NOT_RUN |
| 11 | Multiple users | session capacity, fairness | **BLOCKED** (no RDS/CAL) | — | licensed lab | BLOCKED |
| 12 | Application publishing | launch time, success rate | fake-agent + real host slice | — | host acceptance | PARTIAL |
| 13 | Clipboard | text/image latency | text bridge tested | — | session tests | PARTIAL |
| 14 | Printing | PDF output, latency | local print-to-PDF slice | — | print harness | PARTIAL |
| 15 | Multiple displays | placement, FPS | API/protocol only | — | physical displays | BLOCKED |
| 16 | Audio and microphone | latency, dropouts | host loopback/mic monitor | — | media harness | PARTIAL |
| 17 | Network degradation | recovery, bitrate | not run | — | netem/proxy (needs lab) | NOT_RUN |
| 18 | Session termination/recovery | cleanup, orphan rate | termination tests | — | integration/Windows | PARTIAL |

## Dimensions

| Dimension | NetPlus current | TSplus current | Comparable? |
|---|---|---|---|
| Startup time | measured in integration, not product-level | — | No |
| Connection time | WS/ticket tests | — | No |
| Input-to-display latency | JPEG 106.6/136.6 ms; H.264 448.9/595.9 ms | — | No |
| FPS | 13–17 real host (JPEG) | — | No |
| CPU / RAM | no controlled profile | — | No |
| Bandwidth | H.264 ~33 KB/s vs JPEG ~210 KB/s (one sweep) | — | No |
| Image quality | presets; no objective metric | — | No |
| File throughput | integration tests | — | No |
| Reconnect time | WS tests | — | No |
| Concurrent capacity | **BLOCKED** | — | No |
| Failure rate / stability | test suite only | — | No |

## Rules

- Same host, OS build, app, display, network and measurement tool for both products.
- Three independent repetitions; report median, P95, P99, variance and raw samples.
- Sequential runs on a clean snapshot; no simultaneous execution.
- Any unavailable paid/licensed resource is recorded as BLOCKED, never fabricated.
