# NetPlus performance program

This directory is the working record of the maximum-performance mission for
the remote desktop pipeline. It contains only measured or explicitly marked
unverified content; there are no placeholder numbers.

Status vocabulary (same as the project): `UNKNOWN`, `RESEARCH_REQUIRED`,
`NOT_STARTED`, `IN_PROGRESS`, `IMPLEMENTED_UNVERIFIED`, `TESTED_LOCALLY`,
`INTEGRATION_VERIFIED`, `PERFORMANCE_VERIFIED`, `BLOCKED_EXTERNAL`,
`REJECTED`.

## Canonical files

| Topic | File |
|---|---|
| Mission, loop, hardware profile | [PERFORMANCE_MISSION.md](PERFORMANCE_MISSION.md) |
| RDP / TSplus / NetPlus architecture comparison | [REFERENCE_ARCHITECTURES.md](REFERENCE_ARCHITECTURES.md) |
| Ranked current bottlenecks | [BOTTLENECK_REGISTER.md](BOTTLENECK_REGISTER.md) |
| Chronological optimisation record | [OPTIMIZATION_HISTORY.md](OPTIMIZATION_HISTORY.md) |
| Decisions and rejected paths | [DECISIONS.md](DECISIONS.md) |
| Hard limits and external blockers | [PERFORMANCE_LIMITATIONS.md](PERFORMANCE_LIMITATIONS.md) |
| Capture path measurements | [CAPTURE_COMPARISON.md](CAPTURE_COMPARISON.md) |
| Codec measurements | [CODEC_COMPARISON.md](CODEC_COMPARISON.md) |
| Transport comparison | [TRANSPORT_COMPARISON.md](TRANSPORT_COMPARISON.md) |
| Encoder/GPU classes | [HARDWARE_COMPATIBILITY.md](HARDWARE_COMPATIBILITY.md) |

Benchmark rows and per-run tables stay in
[../PERFORMANCE_BENCHMARKS.md](../PERFORMANCE_BENCHMARKS.md); raw evidence
lives in `research/competitive/evidence/` with dated `E-0xx-*.log` files.

## Rules

1. Measure before deciding; separate contaminated (loaded host) from clean runs.
2. One primary variable per experiment.
3. A correct slower path beats a faster path with stale pixels.
4. No FPS superiority claim without repeated end-to-end evidence.
5. Every entry states baseline, change, result, confidence and commit.
