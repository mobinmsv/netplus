# REA capabilities on this host

**REA package:** `rea-agents@6.7.0`  
**Skill version:** 42  
**Catalog:** 207 MCP tools, 153 CLI commands, 6 MCP prompts (doctor `identity.catalog`)  
**Host:** Windows 11 Pro 10.0.22000, Node 22.20.0, 8 GB RAM class  
**Date:** 2026-12-02

This report separates three different questions:

1. What REA advertises.
2. What this host can actually provide.
3. What that means for the TSplus reference research.

## 1. What REA advertises

The installed skill (v42, reported aligned with the 207-tool catalog) describes these target families. Tool names below come from the skill documentation; the catalog count is aligned, but not every named tool was invoked.

| Target family | Representative tools | Execution/engine requirement |
|---|---|---|
| Native binaries | `open_binary`, `binary_overview`, `analyze_function`, `decompile`, `function`, native data/type tools | A native provider (Hopper, Ghidra, IDA, or Kuna) |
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

The advertised total is not the same as “all tools usable here.” Tool availability is provider- and host-dependent.

## 2. What this host actually provides

### 2.1 Native code analysis: unavailable

`doctor --client opencode --json` reports:

| Provider | Configured | Available |
|---|---|---|
| Hopper | false | false |
| Ghidra | false | false |
| IDA | false | false |
| JADX | false | false |
| Kuna | false | false |

Environment variables for all of these are unset. PATH checks found no `ghidra`, `ghidraRun`, `analyzeHeadless`, `hopper`, `rizin`, `cutter`, `jadx`, or `apktool`. Java exists but Ghidra does not.

**Consequence:** native decompilation, function analysis, pseudocode, native cross-references, and native data/type recovery are **not available**. This is the category needed for native Windows code analysis; whether the TSplus bootstrapper contains native or managed code was not established because it was not analyzed.

### 2.2 Portable static providers: partly available

`capabilities --json` returned four provider records:

| Provider | Operations | Available | Notes |
|---|---:|---:|---|
| `native-macos` | 9 | 0 | `unsupported_host`: macOS utilities require macOS |
| `rea-artifact-graph` | 6 | 5 | Portable artifact inventory; Apple asset catalogs require macOS `assetutil` |
| `rea-dotnet-static` | 3 | 3 | Managed PE/CLI metadata/member inspection available |
| `sqlite` | 1 | 0 | Node 22.20.0 lacks the required `DatabaseSync.limits` API (needs Node 24.15+/26) |

The MCP tool catalog includes `inspect_pe_resources` and the standalone server probe confirmed it is advertised. Portable PE resource/metadata inspection does not require a native decompiler. It is **not** equivalent to code analysis: it cannot provide function logic, decompilation, or behavioral conclusions.

`capabilities` does not list the unconfigured native providers. Its silence is not evidence that they exist; `doctor` is the authoritative provider check.

### 2.3 Other prerequisites not present

No `tshark`, `capinfos`, `sigrok-cli`, WABT (`wasm2wat`), Binwalk, or Unblob was found on PATH. Android tooling is absent. These are not needed for the current TSplus question, but they limit the broader REA capability envelope on this machine.

## 3. MCP availability versus tool availability

Two independent gates exist:

1. **Client connection:** the OpenCode MCP client must connect to the `rea` server before any MCP tool can be called.
2. **Provider availability:** after connection, the selected tool must have a working provider/host dependency.

Current state:

| Gate | Status | Evidence |
|---|---|---|
| OpenCode → REA MCP registration | Aligned | `doctor` opencode registration `aligned`; config command uses `npx -y rea-agents@6.7.0 mcp` |
| OpenCode → REA MCP connection | Failed | `opencode mcp list` → `✗ rea failed: Request timed out`; no REA tools in session |
| REA MCP server standalone | Operational | stdio initialize → `rea@6.7.0`, 207 tools, protocol `2024-11-05` |
| Native provider for PE code | Absent | Hopper/Ghidra/IDA unavailable |
| Portable PE resource provider | Present | `inspect_pe_resources` advertised; artifact graph available |
| Portable .NET static provider | Present | 3/3 operations available |
| SQLite provider | Unavailable | Node 22, not 24.15+/26 |

The observed client connection failure is consistent with a startup/timing issue rather than a missing package: standalone initialization took about 46 seconds, while the client log shows connection attempts ending in `Request timed out` after roughly 36–40 seconds. This is an inference from observed timing, not a vendor statement.

## 4. Applicability to the TSplus research

| Question | REA route | Availability here | Result |
|---|---|---|---|
| What version/signature/hash are the downloaded bootstrappers? | OS file metadata, not REA | Available | **Verified** via PowerShell; matches evidence JSON |
| What native code is inside the installer? | Native provider (`open_binary` + `decompile`/`function`) | **No provider** | **Not performed** |
| What PE resources/metadata does the installer have? | `inspect_pe_resources` / portable metadata | Tool advertised | **Not performed** (deliberately limited to identity metadata; avoid proprietary internals) |
| How does the TSplus web UI/AdminTool behave? | Browser/runtime observation or installed runtime | No isolated VM; no installation | **BLOCKED** |
| How does the HTML5 client perform versus NetPlus? | Runtime measurement in an isolated lab | No VM/trial install | **BLOCKED** |
| How do TSplus security controls behave? | Installed Advanced Security in an isolated lab | No VM/trial install | **BLOCKED** |
| Can we infer behavior from JavaScript/Electron files? | `analyze_javascript_application` | No application tree supplied; installer is a bootstrapper | **Not applicable / not attempted** |

The TSplus bootstrappers are Windows PE files. No REA analysis was run against them, so this report does **not** assert whether they are native or managed internally, what language/framework they use, or what code paths they contain. Only their file identity was verified.

## 5. What REA could do if prerequisites were supplied

This is a capability statement, not a claim that the work was done:

- **With Ghidra or Hopper configured:** open a native binary as a target, inventory functions/strings, decompile selected functions, and record Evidence with explicit limitations. This would still be static analysis, not observed runtime behavior.
- **With the MCP connection repaired:** use the same 207-tool server from OpenCode rather than the CLI.
- **With an isolated Windows VM and authorized trial:** observe the real installation, AdminTool, web portal, HTML5 client, assignment behavior, printing, farm/gateway, and Advanced Security UI. This is the only route to runtime behavioral and performance claims.
- **With a JavaScript/Electron application tree:** statically reconstruct modules and trace features without executing the target.

None of these prerequisites is currently satisfied for TSplus runtime work.

## 6. Bottom line

- REA is **installed**: skill v42 and CLI 6.7.0.
- REA's MCP server **works standalone**: 207 tools.
- REA's MCP connection **fails in the active NetPlus OpenCode session**: `Request timed out`.
- REA's **native analysis providers are absent**: no Hopper, Ghidra, IDA, JADX, or Kuna.
- Portable static metadata/resource and .NET inspection are available, but no TSplus analysis was performed with them.
- TSplus **runtime behavioral analysis remains BLOCKED** by the absence of an authorized isolated VM and by the lack of an installed trial. No behavioral, security, or performance claim is made.
