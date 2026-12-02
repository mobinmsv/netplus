# Research evidence index

| Evidence | Description | Status |
|---|---|---|
| `reference-products.json` | Official installer names/sizes/versions/SHA-256/AuthentiCode signer for Remote Access 19.50 and Advanced Security 7.5; 2FA download failure | Verified |
| `tsplus-changelog.html` | Official TSplus changelog snapshot (contains v19.50, 2026-09-22 and later entries) | Verified |
| `vibefarsi-components.json` | Official VibeFarsi MCP component fetch provenance (paths, byte counts) | Verified |
| `rea-2026-12-02/doctor-opencode.json` | Raw `rea doctor --client opencode --json` output: skill aligned, OpenCode registration aligned, native providers absent | Verified |
| `rea-2026-12-02/capabilities.json` | Raw `rea capabilities --json` output: portable provider availability | Verified |
| `rea-2026-12-02/mcp-list.txt` | `opencode mcp list` output showing `rea connected`; timestamp/cwd included | Verified |
| `rea-2026-12-02/selftests.json` | REA self-tests on an owned JS app and GPL `ls.exe`; MCP/CLI Evidence IDs; live server identity | Verified |
| `rea-2026-12-02/portable-tools.json` | `inspect_pe_resources`/`inspect_go_binary`/`inspect_rust_binary` on all three TSplus files; Evidence IDs and typed rejections | Verified static; 2FA not PE |
| `rea-2026-12-02/ghidra-attempt.json` | Ghidra 12.1.4 + JDK 21 install, provider availability, managed-target rejection, native control timeout | Verified install; installer decompilation BLOCKED |
| `rea-2026-12-02/ghidra/` | Raw doctor/capabilities/error outputs for the Ghidra one-off run | Verified |
| `rea-2026-12-02/tsplus-static.json` | Static identity/signature/PE/resources/manifest/managed-classification evidence for the TSplus bootstrappers | Verified static; runtime BLOCKED |
| `rea-2026-12-02/tsplus-static-strings.json` | Curated installer technology/language/update/license/proxy/security-slide strings | Verified static; not behavioral |
| `rea-2026-12-02/runtime-environment.json` | VM/media/installation-trace checks and 2FA 404 evidence | Verified blocker |
| `../reports/TSPLUS_*.md` | Documentation/static analysis and uncertainty/blocker records | Partial; runtime BLOCKED |
| `../REA_SETUP_REPORT.md` | REA skill/CLI/MCP/provider verification; MCP timeout repair; static analysis summary | Verified toolchain; runtime BLOCKED |
| `../REA_CAPABILITIES.md` | REA capability envelope and host-specific provider availability | Verified toolchain; runtime BLOCKED |
| `../REA_TOOLCHAIN.json` | Machine-readable REA toolchain, provider, self-test and reference-artifact status | Verified |
| `../REA_EXECUTION_LOG.md` | Actual command output and exit/status records | Verified |
| `../reference-features.json` | Static installer findings supplement (8 rows) kept separate from the 127-row matrix mirror | Verified static |
| `../feature-inventory/features.json` | Machine-readable reference feature inventory (127-row matrix mirror) plus supplement pointer | Partial (docs/static only) |
| `docs/evidence/windows-*.jpg` | Real Windows agent frames and input results captured on this host | Verified |

## Status notes

- The REA MCP connection was **repaired and verified connected** on 2026-12-02 (`✓ rea connected`, 207 tools). REA was exercised on an owned JavaScript app and an open-source GPL PE binary, and the portable PE resource provider was used on the signed TSplus bootstrappers.
- The TSplus installers were **not executed**. No TSplus runtime screenshots, UI recordings, network captures or performance measurements exist. Do not fabricate them.
- The 2FA download is a 976-byte Apache 404 HTML page, not a PE; it must not be executed.
- Both main bootstrappers' managed CLI metadata was malformed (duplicate `#GUID` stream). No decompilation or protection bypass was attempted.
- Runtime behavioral analysis remains **BLOCKED** because no isolated Windows VM or Windows media exists (`.project-state/BLOCKERS.md` B-01).
