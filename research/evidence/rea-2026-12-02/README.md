# REA evidence — 2026-12-02

This directory contains verified tool output and derived static metadata from the 2026-12-02 REA session. It contains **no proprietary code, payloads, icons or activation material**.

| File | Contents | Status |
|---|---|---|
| `doctor-opencode.json` | Raw `rea doctor --client opencode --json` output after the MCP repair | Verified |
| `capabilities.json` | Raw `rea capabilities --json` output (provider availability) | Verified |
| `mcp-list.txt` | `opencode mcp list` output showing `rea connected`; includes timestamp/cwd | Verified |
| `selftests.json` | REA self-tests on an owned JS app and GPL `ls.exe`; CLI/MCP Evidence IDs; server identity | Verified |
| `portable-tools.json` | `inspect_pe_resources`, `inspect_go_binary`, `inspect_rust_binary` on all three TSplus files; Evidence IDs and 2FA typed rejections | Verified static; 2FA not PE |
| `tsplus-static.json` | File identity/signature/PE/resource/manifest/managed-classification evidence for the TSplus bootstrappers | Verified static; runtime BLOCKED |
| `tsplus-static-strings.json` | Curated installer technology/language/update/license/proxy/security-slide strings | Verified static; not behavioral |
| `runtime-environment.json` | VM/media/installation-trace checks and 2FA 404 evidence | Verified blocker |
| `ghidra-attempt.json` | Ghidra 12.1.4 + JDK 21 install, provider status, managed-target rejection, native control timeout | Verified install; decompilation BLOCKED |
| `ghidra/` | Raw doctor/capabilities/analyze error outputs for the one-off Ghidra run | Verified |

## Method

- Read-only OS checks: PowerShell `Get-FileHash`, `Get-AuthenticodeSignature`, `VersionInfo`, PE header parsing.
- REA 6.7.0: `inspect-pe-resources`, `inspect-managed-artifact` (MCP summary), `analyze-javascript-application`, `binary_session`.
- No installer was executed.
- No decompilation or protection bypass was attempted.
- No analysis engine was installed.

## Key facts

- Remote Access: SHA-256 `B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7`, Authenticode `Valid`.
- Advanced Security: SHA-256 `33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897`, Authenticode `Valid`.
- Both are PE32 .NET/CLI bootstrappers with six resources and an identical `requireAdministrator` manifest.
- Both managed CLI metadata streams were not admitted (duplicate `#GUID`); no assembly metadata was recovered.
- 2FA download: 976-byte Apache 404 HTML page, not a PE.
- Runtime: **BLOCKED** — no isolated Windows VM/media; no TSplus installation traces.

See `../../REA_EXECUTION_LOG.md` for commands and `../../reports/TSPLUS_RUNTIME_BEHAVIOR.md` for the runtime blocker.
