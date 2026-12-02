# REA setup and availability report

**Date:** 2026-12-02, 19:17–19:52 UTC (22:47–23:22 Asia/Tehran)  
**Scope:** NetPlus / TSplus reference research  
**Method:** loaded the installed `reverse-engineer-anything` skill, verified the pinned `rea-agents@6.7.0` CLI, repaired the OpenCode MCP registration, called REA tools through the live MCP session, ran REA against an owned JavaScript app and an open-source GPL PE binary, and performed lawful static analysis of the official TSplus bootstrappers. The installers were not executed; in a follow-up, Ghidra 12.1.4 + Temurin JDK 21 were installed user-local for a one-off provider retry.

## Executive summary

| Layer | Status | Evidence | Consequence |
|---|---|---|---|
| REA skill | **PRESENT — loaded and aligned** | Skill path `C:\Users\mobinrgb\.agents\skills\reverse-engineer-anything`; version 42; doctor `identity.skill.state = aligned`; 207 tools | Workflow instructions are available in this session |
| REA CLI | **PRESENT — pinned 6.7.0, locally installed** | `rea-agents@6.7.0` in `C:\Users\mobinrgb\.local\share\rea-mcp` (174 packages, 277 MB); also available through `npx` | CLI runs without depending on the npx cache; `rea` is not globally installed or on PATH |
| MCP registration | **ALIGNED** | OpenCode config command points at direct `node.exe` + `scripts/rea.mjs mcp`; doctor registration state `aligned` | Registration matches the running package |
| MCP connection | **CONNECTED** | `opencode mcp list` → `✓ rea connected`; log `2026-12-02T19:18:01.084Z mcp connected server=rea tools=207` | The previous `Request timed out` failure is fixed |
| MCP usable in active session | **YES — 207 tools** | `tools.rea.binary_session`, `analyze_javascript_application` and `inspect_managed_artifact` calls succeeded | REA can be used through MCP, not only through the CLI |
| Portable providers | **AVAILABLE** | Artifact graph 5/6 operations, .NET static 3/3; PE resources and JavaScript analysis demonstrated | Metadata/resource/JavaScript static work is possible |
| Native analysis engines | **GHIDRA 12.1.4 INSTALLED; MANAGED TSPLUS PE REJECTED** | Ghidra 12.1.4 + JDK 21 installed user-local and checksum-verified; provider available; `analyze --provider ghidra` → `managed_target_unsupported`; IDA/JADX/Kuna unconfigured; Hopper unsupported | Ghidra targets native PE only; the TSplus bootstrappers are managed .NET and cannot be opened or decompiled. A native control timed out at 330 s. |
| TSplus static analysis | **PERFORMED (metadata/resources/strings)** | Authenticode, PE headers, resources, manifest, managed classification, static strings; two REA resource Evidence IDs | Lawful static facts are now recorded; no code was copied |
| Runtime TSplus behavioral analysis | **BLOCKED** | No isolated Windows VM or Windows media; installers not executed; no installation traces | No runtime, UI, security-behavior or performance claim can be made |

**Bottom line:** REA is installed, the OpenCode MCP connection now works, and the portable static path was exercised on real artifacts and on the signed TSplus bootstrappers. Ghidra 12.1.4 is available for native PE but rejects the managed TSplus PE; no decompilation was produced. TSplus runtime analysis remains blocked by the absence of an isolated Windows environment.

## 1. MCP timeout diagnosis and fix

### 1.1 Before the fix

The OpenCode registration launched `npx` on every connection:

```text
$ opencode mcp list
✓ animorio   connected
✓ browse     connected
✗ rea        failed: Request timed out
✓ vibefarsi  connected
```

OpenCode's log recorded connection attempts ending after roughly 38–48 seconds:

```text
timestamp=2026-12-02T16:57:44.283Z level=WARN message="mcp connect failed" server=rea
  status.status=failed status.error="Request timed out" directory="D:\\Desktop\\Codes\\Projects\\netplus"
  http.span=41615
```

A standalone direct-node stdio probe measured:

```text
FIRST_RESULT_MS=16870
TOOLS=207
TOTAL_MS=25131
```

An earlier npx-based probe measured `INITIALIZE_MS=46439` and `TOOLS_LIST_MS=49773`. The failure was therefore consistent with a client startup timeout being exceeded by the npx cold-start path. This timing diagnosis is an inference from observed measurements; the repair itself was verified empirically.

### 1.2 Changes applied

A backup was created first:

```text
C:\Users\mobinrgb\.config\opencode\opencode.jsonc.bak-2026-12-02-rea
```

The pinned package was installed into a stable local prefix (not global, not on PATH):

```powershell
npm install --prefix "C:/Users/mobinrgb/.local/share/rea-mcp" --no-audit --no-fund rea-agents@6.7.0
# added 174 packages in 5m; package version 6.7.0
```

The OpenCode `rea` entry was changed from `cmd.exe /d /c npx ...` to a direct node command, and explicit timeouts were added:

```jsonc
"mcp": {
  "timeout": {
    "startup": 120000,
    "catalog": 120000,
    "execution": 600000
  },
  "rea": {
    "type": "local",
    "command": [
      "C:/Program Files/nodejs/node.exe",
      "C:/Users/mobinrgb/.local/share/rea-mcp/node_modules/rea-agents/scripts/rea.mjs",
      "mcp"
    ],
    "timeout": 600000,
    "enabled": true
  }
}
```

OpenCode normalizes the legacy entry into its resolved `mcp.servers` form and expands the per-server integer timeout to startup/catalog/execution objects. Timeout values are milliseconds per the official OpenCode MCP documentation.

### 1.3 After the fix

```text
$ opencode mcp list   # run from D:/Desktop/Codes/Projects/netplus
✓ animorio   connected
✓ browse     connected
✓ rea        connected
✓ vibefarsi  connected
```

```text
timestamp=2026-12-02T19:18:01.084Z level=INFO message="mcp connected" server=rea tools=207
  directory="D:\\Desktop\\Codes\\Projects\\netplus"
```

The live MCP server identity, obtained through `tools.rea.binary_session`, was:

```json
{
  "package": {"name": "rea-agents", "version": "6.7.0",
    "root_path": "C:\\Users\\mobinrgb\\.local\\share\\rea-mcp\\node_modules\\rea-agents"},
  "server": {"name": "rea", "version": "6.7.0"},
  "sdk": {"server": "2.3.1", "client_test": "2.3.1", "core": "2.3.1"},
  "negotiated_protocol_version": "2025-11-25",
  "client": {"name": "opencode", "version": "2.3.2"},
  "catalog": {"counts": {"cli_commands": 153, "mcp_tools": 207, "mcp_prompts": 6}}
}
```

The CLI reports `opencode v2.2.5`; the connected MCP client reports `2.3.2`. Both observed values are recorded rather than reconciled by guesswork.

## 2. Skill, CLI and provider verification

### 2.1 Skill

- Installed at `C:\Users\mobinrgb\.agents\skills\reverse-engineer-anything`.
- `name: reverse-engineer-anything`, `version: "42"`.
- Loaded in this session with the skill tool.
- Doctor: `installed_version: 42`, `installed_tool_count: 207`, `state: aligned`, `remediation: null`.

### 2.2 CLI

- `rea` is **not** globally installed and **not** on PATH (`command -v rea` → none; `npm ls -g` has no `rea-agents`).
- Local prefix install: `C:\Users\mobinrgb\.local\share\rea-mcp\node_modules\rea-agents`, version 6.7.0.
- `node <rea>/scripts/rea.mjs --version` → `6.7.0`.
- Doctor exit 0: `healthy: true`, `environment_healthy: false`; OpenCode registration `aligned`; `live_server.state` is `unknown` because doctor cannot inspect the active session.
- Catalog: 153 CLI commands, 207 MCP tools, 6 MCP prompts; SDK 2.3.1.

### 2.3 Providers and engines

`capabilities --json` reports:

| Provider | Available operations/groups | Status |
|---|---:|---|
| `rea-artifact-graph` v1 | 5/6 | Available; Apple asset catalogs require macOS `assetutil` |
| `rea-dotnet-static` v1 | 3/3 | Available; managed metadata parsing attempted |
| `sqlite` | 0/1 | Requires Node 24.15+/26; host is Node 22.20.0 |
| `native-macos` | 0/9 | Unsupported on Windows |

Native candidates:

| Provider | Status | Reason |
|---|---|---|
| Ghidra | `available` | 12.1.4 installed user-local; JDK 21.0.13.1; native PE only, managed target rejected |
| Hopper | `unsupported_host` | Hopper integration is macOS-only |
| IDA | `not_configured` | `REA_IDA_MCP_CONFIG` unset |
| JADX | `not_configured` | Caller-supplied `jadx-headless-mcp` 0.7.1 JAR required |
| Kuna | `not_configured` | Caller-supplied Kuna executable required |

In the first pass no analysis engine was installed. In the follow-up, Ghidra 12.1.4 and Temurin JDK 21 were installed user-local because the task explicitly requested it. The initial `capabilities` run reported Ghidra `runtime_unavailable` because the host injects `JDK_JAVA_OPTIONS`, `JAVA_TOOL_OPTIONS` and `_JAVA_OPTIONS`, which made the Java version probe exceed its deadline; unsetting those variables for the one-off run made the provider available. No other engine was installed.

### 2.4 Ghidra 12.1.4 install and one-off retry

- **Install:** official GitHub release `Ghidra_12.1.4_build`, asset `ghidra_12.1.4_PUBLIC_20260921.zip`, 569,649,598 bytes, SHA-256 `ddac49f903da9d5bac833e5cc79395098b9c33cfd3279be5f31bd00387d2d4db` (published and observed match). Temurin JDK `21.0.13.1+2`, 205,447,663 bytes, SHA-256 `bbebea1469996b276683c9299c227b294f85c847039c82633218186a4ad4fbf2` (match). Installed under `C:/Users/mobinrgb/.local/share/ghidra/ghidra_12.1.4_PUBLIC` and `C:/Users/mobinrgb/.local/share/jdk21/jdk-21.0.13.1+2`.
- **Provider check:** with `GHIDRA_INSTALL_DIR` and `JAVA_HOME` set, `doctor` reports Ghidra configured/available, provider version 12.1.4, Java 21.0.13.1, headless and native decompiler present. `capabilities` reports `available` after the Java-option variables are unset.
- **Installer retry:** `analyze Setup-TSplus.exe --provider ghidra --format json` exits 1 in 36.7 s with `capability_unavailable` / `unsupported_provider`, selection reason `target_unsupported`, and rejection `managed_target_unsupported`: “Windows Ghidra P0 accepts native PE applications and DLLs; managed or unclassified PE targets are unsupported.” No `binary_overview`, Evidence ID or decompilation was produced.
- **Native control:** `ls.exe` (GPL) and `true.exe` (GPL) were admitted and imported by Ghidra, but both exceeded the 330 s `REA_GHIDRA_STARTUP_TIMEOUT_MS` deadline (347 s and 392 s wall time). No completed native analysis Evidence was produced.
- **Raw evidence:** `research/evidence/rea-2026-12-02/ghidra-attempt.json` and `research/evidence/rea-2026-12-02/ghidra/`.
- **Persistent MCP:** the running OpenCode MCP server was not restarted with `GHIDRA_INSTALL_DIR`/`JAVA_HOME`, so the persistent MCP session does not expose Ghidra. The provider checks and installer retry were one-off CLI runs.

## 3. REA self-tests on owned/open-source artifacts

| Test | Target | Command | Result |
|---|---|---|---|
| JavaScript analysis | Owned 3-file ES module app (`index.js`, `lib/greeting.js`, `lib/flags.js`) | `rea analyze-javascript-application <path> --json` | Exit 0; Evidence `ev_25cbc65d…`; 4 relevant files, 3 parsed JS files, 94 AST nodes, 6 findings, 0 parse failures |
| JavaScript analysis via MCP | Same app | `tools.rea.analyze_javascript_application` | Evidence `ev_9482fd07…`; summary returned |
| PE resources | `C:/Program Files/Git/usr/bin/ls.exe` (GNU coreutils, GPL) | `rea inspect-pe-resources <path> --json`; MCP `tools.rea.inspect_pe_resources` | CLI Evidence `ev_82a7979b…`; MCP Evidence `ev_776cafc9…`; PE32+, one RT_MANIFEST resource; complete coverage |
| MCP liveness | Live server | `tools.rea.binary_session({})` | 207 tools; server identity and provider matrix returned |
| Managed metadata | TSplus bootstrappers | `tools.rea.inspect_managed_artifact` | Callable, but both returned `malformed` due to duplicate `#GUID` metadata stream |

These tests prove the CLI, the MCP route, the JavaScript analyzer and the portable PE resource provider are operational. They do not prove native code analysis; the Ghidra retry is recorded in section 2.4.

The same portable tools were run on both valid TSplus bootstrappers through MCP: `inspect_pe_resources` returned 6 resources each (Evidence `ev_3aa08e06…` / `ev_e7a38835…`); `inspect_go_binary` found no Go build-info record (Evidence `ev_aaf7b406…` / `ev_ae925c99…`); `inspect_rust_binary` found no `.dep-v0` section (Evidence `ev_f53bf189…` / `ev_c97f381e…`). The 2FA file was rejected as non-PE. These are bounded negative static results, not runtime behavior.

## 4. TSplus static analysis summary

Full details are in `research/reports/TSPLUS_ANALYSIS.md` and `research/evidence/rea-2026-12-02/`. Key verified facts:

- **Remote Access** `Setup-TSplus.exe`: 5,228,344 bytes, file version 19.50.0.0, SHA-256 `B731212F…47BC7`, Authenticode `Valid`, signer `CN=TSplus SAS` (thumbprint `9C2B63BA…4EA0`), timestamped by DigiCert.
- **Advanced Security** `Setup-TSplus-Security.exe`: 3,463,960 bytes, file version 7.5.0.0, SHA-256 `33E781EB…4897`, Authenticode `Valid`, same signer/thumbprint/timestamp authority; company name `Remote Access World`.
- Both are PE32 .NET/CLI executables (`mscoree.dll`, CLI runtime 2.5, IL-only), 3 sections, high-entropy `.text` (7.967 / 7.9311). The certificate table exactly occupies the overlay, so no additional unsigned appended payload was observed.
- Both contain 6 PE resources: three icons (248×248, 125×125, 48×48), one group icon, one version resource, one manifest. The manifest is identical in both files, requests `requireAdministrator`, and lists supportedOS GUIDs from Vista through Windows 10.
- REA's portable managed provider **did not admit** the CLI metadata: duplicate `#GUID` stream at offsets 4,627,996 and 2,894,680. Assembly/reference metadata was not recovered. No decompilation, metadata repair or protection bypass was attempted; the cause is not asserted.
- Static strings show the embedded `Setup._7zip.7z.exe/.dll` module, eight installer language INI files per product, update/download identifiers, license and proxy controls in the Security bootstrapper, and Advanced Security installation slide resources (brute-force, known attackers, time-based access, trusted devices, country limits, encryption attacks).
- **2FA** `Setup-TSplus-2FA.exe`: 976 bytes, SHA-256 `59EF226E…EBBD`, not a PE file; it is an Apache **404** HTML page titled “Object not found!”. Authenticode status `UnknownError`. It must not be executed.
- Portable Go/Rust inspections found no embedded build metadata in either valid bootstrapper; the 2FA file is an HTML 404 page, not a PE.
- Ghidra 12.1.4 is configured and available, but the TSplus bootstrappers are managed .NET PE files and are rejected with `managed_target_unsupported`. No `open_binary`/`binary_overview`/decompilation was produced. Native GPL controls were imported but timed out at 330 s.

These are static artifact facts, not runtime behavior. Installer strings and slide resources are not evidence that the corresponding controls work.

## 5. Why TSplus runtime analysis remains BLOCKED

The required execution conditions are not met:

1. **No isolated Windows VM.** `Get-VM` returned zero rows; the Hyper-V VM directory does not exist; Hyper-V services (`vmms`, `vmcompute`) are running but no VM is defined.
2. **No Windows installation media.** The only ISO found was an unrelated Arch Linux image in `D:\Downloads`. The Windows Sandbox binary is absent.
3. **No installer execution.** The signed bootstrappers were not run on this production workstation. No TSplus install directories, uninstall entries, processes, services or scheduled tasks were found. Prefetch was not readable without elevation, so no prefetch-based execution claim is made.
4. **Managed-target decompilation unavailable.** Ghidra 12.1.4 is installed and available for native PE, but rejects the managed TSplus PE with `managed_target_unsupported`; native GPL controls timed out at 330 s. IDA/JADX/Kuna/Hopper remain unavailable.
5. **Authorization boundary.** Proprietary protected internals were not inspected, decompiled, repaired or bypassed.

Consequently, no TSplus runtime behavior, UI workflow, security-control behavior or performance was observed. `.project-state/BLOCKERS.md` B-01 remains in force.

## 6. Safety and non-actions

- No `rea setup` configuration-writing command was run; the OpenCode config was edited directly, with a backup.
- Ghidra 12.1.4 + Temurin JDK 21 were installed user-local (checksum-verified); no Hopper/IDA/JADX/Kuna/Binwalk/Unblob installation.
- No global npm installation.
- No TSplus installer execution.
- No license, activation, trial-restriction or Windows security bypass.
- No decompilation, metadata repair or protected-internal inspection.
- No proprietary code, assets, icons or extracted payloads copied; only metadata, hashes, resource names and filtered strings were recorded.
- No runtime capture, network interception or performance measurement.

## 7. Evidence paths

- `research/REA_TOOLCHAIN.json` — machine-readable status.
- `research/REA_CAPABILITIES.md` — capability envelope.
- `research/REA_EXECUTION_LOG.md` — actual commands and outputs.
- `research/reference-features.json` — static installer findings supplement.
- `research/evidence/rea-2026-12-02/doctor-opencode.json`
- `research/evidence/rea-2026-12-02/capabilities.json`
- `research/evidence/rea-2026-12-02/mcp-list.txt`
- `research/evidence/rea-2026-12-02/selftests.json`
- `research/evidence/rea-2026-12-02/tsplus-static.json`
- `research/evidence/rea-2026-12-02/tsplus-static-strings.json`
- `research/evidence/rea-2026-12-02/runtime-environment.json`
- `research/reports/TSPLUS_RUNTIME_BEHAVIOR.md` — runtime blocker and non-claims.

## 8. Recommended next actions

1. **Native static analysis:** Ghidra 12.1.4 is installed and available, but it rejects managed PE targets by design. For native PE work, raise `REA_GHIDRA_STARTUP_TIMEOUT_MS` above 330000 or disable expensive analyzers (the native control timed out on this 2-core host). For the managed TSplus bootstrappers, the portable resource/string/Go/Rust path is the available static route; no decompilation is claimed.
2. **If runtime analysis is authorized:** provision an isolated Windows Server 2022/2025 VM snapshot with a 5-user trial, synthetic users/groups, an isolated virtual network, and execute `research/reports/TSPLUS_WORKFLOWS.md`. Do not install the trial on this workstation.
3. **Re-check the 2FA download URL** on the official TSplus product page; the recorded URL returns a 404.
4. **Keep the local pinned install** and re-run `doctor --client opencode --json` after any REA or OpenCode upgrade.
