# REA capabilities on this host

**REA package:** `rea-agents@6.7.0` (local prefix install and npx)  
**REA skill:** version 42, aligned  
**Catalog:** 207 MCP tools, 153 CLI commands, 6 MCP prompts  
**MCP connection:** connected in OpenCode, 207 tools, protocol 2025-11-25  
**Host:** Windows 11 Pro 10.0.22000, Node 22.20.0, 7.93 GB RAM  
**Date:** 2026-12-02

This report separates four questions:

1. What REA advertises.
2. What this host can provide.
3. What was actually demonstrated.
4. What that means for TSplus reference research.

## 1. What REA advertises

The installed skill (v42, reported aligned with the 207-tool catalog) describes these target families. Tool names are from the skill/product catalog; not every named tool was invoked.

| Target family | Representative tools | Execution/engine requirement |
|---|---|---|
| Native binaries | `open_binary`, `binary_overview`, `analyze_function`, `decompile`, `function`, native data/type tools | A native provider (Ghidra, Hopper, IDA, Kuna) |
| Windows PE metadata/resources | `inspect_pe_resources`, `inspect_managed_artifact`, managed member tools | Portable for PE resources and managed metadata; native code analysis needs a provider |
| JavaScript/Electron | `analyze_javascript_application`, `trace_application_feature`, export-shape comparison | No native engine; static JS reconstruction |
| Browser/Electron runtime | `capture_browser_scenario`, `list_browser_targets`, Electron inspection tools | A user-owned running target and appropriate client/runtime access |
| Archives/packages | `open_binary` (archive route), `inspect_artifact`, `extract_artifact` | Portable artifact graph; some platform-specific members need host tools |
| Android | `inspect_android_package`, class/method tools | Caller-supplied JADX and Java |
| Firmware | `inspect_firmware_regions`, `extract_firmware` | Caller-supplied Binwalk/Unblob on Linux |
| Web/network captures | `inspect_web_network_capture`, `inspect_pcap_capture`, packet-field tools | HAR/SAZ/pcap files; TShark/capinfos for pcap |
| Signals | `inspect_signal_decoders`, `decode_signal_recording` | Caller-supplied sigrok-cli on Linux |
| WebAssembly | `inspect_wasm_artifact` | Caller-supplied WABT |
| EVM bytecode | `inspect_evm_interface` | Built-in, no chain lookup |
| Go/Rust metadata | `inspect_go_binary`, `inspect_rust_binary` | Built-in, no engine |
| SQLite snapshots | `inspect_sqlite_database` | Node 24.15+/26 native SQLite limits |
| Managed .NET | `inspect_managed_artifact`, `inspect_managed_members`, comparison tools | Portable static provider |
| Apple/macOS | Mach-O, plist, keyed archive, asset catalog, native UI tools | macOS host utilities |

The advertised total is not the same as “all tools usable here.” Availability is provider- and host-dependent.

## 2. What this host actually provides

### 2.1 MCP connection: working

| Gate | Status | Evidence |
|---|---|---|
| OpenCode registration | Aligned | Doctor: `registration:opencode` healthy; config command is direct `node.exe` + `scripts/rea.mjs mcp` |
| OpenCode connection | Connected | `opencode mcp list` → `✓ rea connected`; log `mcp connected server=rea tools=207` |
| Live server identity | Verified | `tools.rea.binary_session`: `rea-agents@6.7.0`, server 6.7.0, SDK 2.3.1, protocol 2025-11-25 |
| Tool calls | Usable | `binary_session`, `analyze_javascript_application`, `inspect_managed_artifact` all returned |

The prior `Request timed out` failure was consistent with the npx launch path exceeding the client startup window. The fix (direct node, local pinned package, 120 s startup/catalog timeout) is recorded in `REA_SETUP_REPORT.md`.

### 2.2 Native code analysis: Ghidra available, managed target rejected

`doctor --client opencode --json` reports:

| Provider | Configured | Available | Reason |
|---|---|---|---|
| Ghidra | true | true | 12.1.4 installed user-local; JDK 21.0.13.1; provider available; managed PE targets rejected by design |
| Hopper | false | false | Hopper integration unsupported on Windows |
| IDA | false | false | `REA_IDA_MCP_CONFIG` unset |
| JADX | false | false | caller-supplied JADX MCP JAR required |
| Kuna | false | false | caller-supplied Kuna executable required |

**Consequence:** Ghidra is available for native PE, but the TSplus bootstrappers are managed .NET PE and are rejected with `managed_target_unsupported`; no decompilation, pseudocode, function analysis or native cross-reference recovery was produced for them. Native GPL controls (`ls.exe`, `true.exe`) were imported but exceeded the 330 s startup deadline on this host. Hopper/IDA/JADX/Kuna remain unavailable. No other engine was installed.

### 2.3 Portable static providers: available

`capabilities --json` returned four provider records:

| Provider | Available | Status |
|---|---:|---|
| `rea-artifact-graph` v1 | 5/6 operations | Portable artifact inventory; Apple asset catalogs require macOS |
| `rea-dotnet-static` v1 | 3/3 operations | Managed PE/CLI metadata/member inspection |
| `sqlite` | 0/1 | Requires Node 24.15+/26; host is Node 22.20.0 |
| `native-macos` | 0/9 | macOS only |

Portable PE resource inspection does **not** require a native decompiler. It provides resource type/name/language trees, payload ranges and SHA-256 hashes, and icon-group metadata. It is not code analysis.

### 2.4 Other prerequisites not present

Ghidra 12.1.4 is installed user-local (not on PATH). No `tshark`, `capinfos`, `sigrok-cli`, WABT, Binwalk, Unblob, JADX, apktool, IDA or Kuna was found. Java 21 is installed for Ghidra; the system default remains Java 20/17. SQLite inspection is blocked by the Node version.

## 3. What was actually demonstrated

| Capability | Target | Result |
|---|---|---|
| MCP connect + tool listing | Live OpenCode session | 207 tools; server identity verified |
| JavaScript static analysis | Owned 3-file ES module app | Evidence `ev_25cbc65d…` (CLI) and `ev_9482fd07…` (MCP); 3 JS files parsed, 0 parse failures |
| Portable PE resource inventory | `C:\Program Files\Git\usr\bin\ls.exe` (GNU coreutils, GPL) | Evidence `ev_82a7979b…`; PE32+, one RT_MANIFEST; complete coverage |
| Portable PE resource inventory via MCP | Same `ls.exe` | Evidence `ev_776cafc9…`; PE32+, one RT_MANIFEST; complete coverage |
| Go metadata inspection | Both valid bootstrappers | Evidence `ev_aaf7b406…` and `ev_ae925c99…`; PE/i386; no Go build-info record found |
| Rust metadata inspection | Both valid bootstrappers | Evidence `ev_f53bf189…` and `ev_c97f381e…`; PE/i386; no `.dep-v0` section |
| Non-PE rejection | 2FA 404 page | `inspect_pe_resources`: `invalid_request`; Go/Rust: `unsupported_target` |
| Portable PE resource inventory | TSplus Remote Access and Advanced Security bootstrappers | Evidence `ev_e772f22b…` and `ev_3daaf2e3…`; six resources each, complete coverage |
| Managed static classification | TSplus bootstrappers | Callable, but metadata `malformed` (duplicate `#GUID`), so assembly metadata was not admitted |
| Static strings | TSplus bootstrappers | Installer technology, language files, update/download, license/proxy, security slide names |

| Ghidra native PE provider | TSplus `Setup-TSplus.exe` | `analyze --provider ghidra`: `capability_unavailable` / `managed_target_unsupported`; no Evidence, no `binary_overview` |
| Ghidra native control | `ls.exe`, `true.exe` (GPL) | `provider_timeout` at 330 s after import; no completed analysis Evidence |

Ghidra 12.1.4 + Temurin JDK 21 were installed user-local and checksum-verified. The provider is available, but its Windows P0 profile is native-PE-only. See `research/evidence/rea-2026-12-02/ghidra-attempt.json`.

This is the demonstrated envelope. It is narrower than the advertised catalog.

## 4. Applicability to the TSplus research

| Question | REA route | Availability here | Result |
|---|---|---|---|
| What version/signature/hash are the bootstrappers? | OS file metadata | Available | **Verified**; matches recorded evidence |
| What PE resources/metadata/manifest do they contain? | `inspect_pe_resources` | Available | **Verified**: 6 resources, manifest requires admin |
| Are they native or managed? | `inspect_managed_artifact` | Portable provider available | **Observed CLI header / .NET IL-only**; metadata malformed, assembly identity not admitted |
| What installer technology/feature strings are present? | Static strings | Available | **Verified presence**, not behavior |
| What native code is inside? | Ghidra 12.1.4 (native PE only) | Provider available | **Rejected**: managed .NET PE, `managed_target_unsupported`; no decompilation |
| How does the TSplus UI/AdminTool behave? | Runtime observation / installed trial | No isolated Windows VM | **BLOCKED** |
| How does the HTML5 client perform versus NetPlus? | Runtime measurement in an isolated lab | No VM/trial install | **BLOCKED** |
| How do Advanced Security controls behave? | Installed product in an isolated lab | No VM/trial install | **BLOCKED** |
| Can we infer behavior from JavaScript/Electron files? | `analyze_javascript_application` | No application tree supplied | Not applicable to the bootstrapper |

The bootstrappers are Windows PE files. Static analysis shows .NET/CLI structure and resources, but does **not** establish runtime behavior, UI flow, security-control effectiveness, or performance.

## 5. What REA could do if prerequisites were supplied

This is a capability statement, not a claim that the work was done:

- **With Ghidra installed (native PE only):** open a native binary, inventory functions/strings and decompile selected functions. This is static analysis, not runtime behavior. The managed TSplus bootstrapper is rejected by the provider; raising the 330 s startup timeout would only help native targets, which also timed out here.
- **With an isolated Windows VM and authorized trial:** observe installation, AdminTool, web portal, HTML5 client, assignments, printing, farm/gateway and Advanced Security UI. This is the only route to runtime behavioral and performance claims.
- **With a JavaScript/Electron application tree:** statically reconstruct modules and trace features without executing the target.
- **With Node 24.15+:** use the portable SQLite inspector.

None of the missing prerequisites is satisfied for TSplus runtime work.

## 6. Bottom line

- REA is **installed and connected**: skill v42, CLI 6.7.0, MCP 207 tools.
- Portable **PE resource, managed-static and JavaScript** paths are usable; PE and JS paths were demonstrated.
- Native **decompilation is unavailable for the TSplus bootstrappers**: Ghidra 12.1.4 is installed and available for native PE, but rejects the managed .NET PE; native controls timed out at 330 s. Hopper, IDA, JADX and Kuna are absent.
- TSplus **static metadata/resources/strings** were analyzed lawfully; no code was decompiled or copied.
- TSplus **runtime behavioral analysis remains BLOCKED** by the absence of an isolated Windows VM/media. No behavioral, security or performance claim is made.
