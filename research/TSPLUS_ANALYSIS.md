# TSplus analysis — pointer

The canonical report is **[`research/reports/TSPLUS_ANALYSIS.md`](reports/TSPLUS_ANALYSIS.md)**.

Latest verified additions (2026-12-02):

- Portable REA tools on all three installers: `inspect_pe_resources` → 6 resources each (Evidence `ev_3aa08e06…` / `ev_e7a38835…`); `inspect_go_binary` and `inspect_rust_binary` found no Go/Rust metadata; 2FA is a 404 HTML page, not a PE.
- Ghidra 12.1.4 + Temurin JDK 21 were installed user-local and checksum-verified. The provider is available, but `analyze Setup-TSplus.exe --provider ghidra` (the CLI `open_binary` path) fails with `managed_target_unsupported`: “Windows Ghidra P0 accepts native PE applications and DLLs; managed or unclassified PE targets are unsupported.” No `binary_overview`, Evidence ID or decompilation.
- Native GPL controls (`ls.exe`, `true.exe`) were imported but timed out at the 330 s Ghidra startup deadline on this host.
- Raw evidence: `research/evidence/rea-2026-12-02/ghidra-attempt.json`, `.../ghidra/`, `.../portable-tools.json`.

Runtime behavior remains **BLOCKED**; see [`research/reports/TSPLUS_RUNTIME_BEHAVIOR.md`](reports/TSPLUS_RUNTIME_BEHAVIOR.md). This pointer exists because the task references used the short path; the canonical content is not duplicated.
