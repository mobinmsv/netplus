# Benchmark

**Date:** 2026-12-05  
**Repository:** `D:\Desktop\Codes\Projects\netplus` (670 tracked files)  
**Method:** same machine, same shell, three warm runs per command. `graphify query` used `--budget 1200`; `git grep` searched the exact symbol `requireApplicationLaunchAccess` in `apps/api/src`. Wall time from bash `time`; output bytes from `wc -c`. No provider token telemetry is exposed by this harness, so no exact token-saved number is claimed.

## Baseline vs final

| Metric | Baseline | Final | Change |
|---|---:|---:|---:|
| Graph nodes / edges | 2,341 / 6,078 | 2,951 / 7,536 | +26% / +24% (source grew; graph updated) |
| Graph query runs (s) | 4.229, 2.516, 2.591 | 3.384, 1.832, 1.764 | median 2.591 → 1.832, **−29.3%** |
| Graph query output | 4,098 B | 4,144 B | ~same bounded packet |
| `git grep` runs (s) | 0.793 (cold), 0.199, 0.211 | 0.101, 0.077, 0.077 | median 0.199 → 0.077, **−61%** (noise-sensitive) |
| Retrieval footprint for the question | 25,704 B (two relevant files) | 4,144 B (scoped graph packet) | **−83.9%** |
| Global skills | 1 in `skills/` + 13 legacy design stubs | 12 in `skills/` + 10 Understand compatibility skills | more on-demand capabilities |
| Global agents | 0 | 9 | 5 ECC + 4 custom |
| Plugins | 2 (`ponytail`, `graphify`) | 3 (+ Superpowers) | no duplicates |
| MCP connections | 4 | 4 | preserved |
| Always-loaded global instructions | 0 lines | 37 lines (~2.4 KB) | deliberate small increase |

The graph query speedup is measured, not causal: the graph was rebuilt after Phase 6 code changes, so node count, cache state and machine load changed. It is reported as an observation, not a controlled experiment.

## What the graph packet contains

For “Where is session authorization enforced?”, the query returned a 315-node BFS subgraph, truncated to a 1,200-token budget, naming `authorization.ts`, `requireApplicationLaunchAccess()`, `sessions.ts`, `SessionRow`, `issueSessionForUser()` and related nodes with source paths and line locations. Reading the two central files directly would be 25.7 KB; the graph packet was 4.1 KB. The graph still requires a follow-up read for exact code, but it narrows the search.

## What was not measurable

- **Provider token usage:** not exposed; byte footprint is the proxy.
- **Human “time to understand architecture”:** no controlled human task was run. Graphify updated the report and queries work; this is not a measured productivity number.
- **Multi-agent task time:** the two availability checks were trivial and intentionally did no work. A fair fan-out benchmark requires a second controlled task; not claimed.
- **Test/verification reliability:** no product code changed in this optimization, so there was no before/after test-reliability comparison. Existing test evidence is in `docs/TEST_REPORT.md` and `docs/INSTALLATION_TEST_REPORT.md`.
- **Context compaction savings:** OpenCode’s provider usage is not exposed; the manual strategic-compact adaptation was not exercised in a long session.

## Remaining bottlenecks

1. Graphify query still takes ~1.8–3.4 s on this host and is AST-only; SQL symbol extraction needs the optional parser.
2. The graph does not replace reading exact code; it reduces the search space.
3. Understand Anything’s full analysis is token-heavy and remains on-demand.
4. Always-loaded instructions grew by 37 global + 9 project lines; this is intentional but should be monitored.
5. The experimental Desktop `browser` tool detached after the service reload; use the `browse` MCP meanwhile.
6. No token telemetry means future optimization needs a provider-side measurement harness.

## Reproduce

```bash
cd /d/Desktop/Codes/Projects/netplus
graphify update .
TIMEFORMAT='%3R'; time graphify query "Where is session authorization enforced?" --budget 1200 > /tmp/gq.txt
wc -c /tmp/gq.txt
TIMEFORMAT='%3R'; time git grep -n "requireApplicationLaunchAccess" -- apps/api/src
```
