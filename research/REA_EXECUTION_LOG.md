# REA execution log

**Date:** 2026-12-02, 19:17–19:55 UTC (22:47–23:25 Asia/Tehran)  
**Agent:** `rea-research-agent` (NetPlus subagent)  
**Scope:** repair the OpenCode REA MCP timeout, verify the installed skill/CLI/MCP/providers, exercise REA on owned/open-source artifacts, and perform lawful static analysis of the official TSplus bootstrappers. In the first pass no analysis engine was installed; a follow-up installed Ghidra 12.1.4 + Temurin JDK 21 user-local. No TSplus installer was executed.

**Overall result:** REA skill v42 **aligned and loaded**; `rea-agents@6.7.0` **installed locally and via npx**; OpenCode MCP **connected and usable** (207 tools); portable static providers **usable**; native engines **absent**; TSplus static metadata/resources/strings **analyzed**; TSplus runtime behavioral analysis **BLOCKED** (no isolated Windows VM/media).

> A prior read-only session recorded the MCP connection as failed (`Request timed out`) and performed no TSplus analysis. That finding was accurate at the time and is superseded by the repair recorded below. The earlier log is retained in Git history.

---

## 1. Host and client environment

| Check | Command | Observed result |
|---|---|---|
| Shell | Git Bash; PowerShell for Windows checks | `win32 x64` |
| OS | `Get-CimInstance Win32_OperatingSystem` | `Microsoft Windows 11 Pro 10.0.22000`, build 22000 |
| RAM | `Get-CimInstance Win32_ComputerSystem` | 7.93 GB |
| Node.js | `node --version` | `v22.20.0` |
| npm | `npm --version` | `10.9.9` |
| OpenCode CLI | `opencode --version` | `opencode v2.2.5` |
| Connected MCP client | `tools.rea.binary_session` | `opencode` 2.3.2 |
| REA on PATH | `command -v rea` | none |
| Global REA install | `npm ls -g --depth=0` | no `rea-agents` |
| Local REA install | `C:/Users/mobinrgb/.local/share/rea-mcp` | 6.7.0, 174 packages, 277 MB |

The CLI and the connected MCP client report different OpenCode versions (2.2.5 vs 2.3.2). Both values are recorded as observed; no reconciliation is asserted.

---

## 2. MCP timeout: diagnosis and repair

### 2.1 Before

```text
$ opencode mcp list
✓ animorio   connected
✓ browse     connected
✗ rea        failed: Request timed out
✓ vibefarsi  connected
```

Log evidence:

```text
timestamp=2026-12-02T16:57:44.283Z level=WARN message="mcp connect failed" server=rea
  status.status=failed status.error="Request timed out" http.span=41615
  directory="D:\\Desktop\\Codes\\Projects\\netplus"
```

The old registration launched npx on every start:

```json
"rea": {
  "type": "local",
  "command": ["cmd.exe", "/d", "/c", "npx", "-y", "rea-agents@6.7.0", "mcp"],
  "enabled": true
}
```

### 2.2 Timing probes

Direct-node stdio probe (`node <rea>/scripts/rea.mjs mcp`), not through OpenCode:

```text
FIRST_RESULT_MS=16870
TOOLS=207
TOTAL_MS=25131
EXIT=0
```

An earlier npx probe measured:

```text
INITIALIZE_MS=46439
TOOLS=207
TOOLS_LIST_MS=49773
EXIT=0
```

The client-side failures occurred at `http.span` 38,037–48,426 ms. The timing is consistent with npx startup exceeding the client's startup window. This is an inference from observed timings, not a vendor statement.

### 2.3 Repair steps

1. Backed up the OpenCode config:

```text
C:\Users\mobinrgb\.config\opencode\opencode.jsonc.bak-2026-12-02-rea
```

2. Installed the pinned package into a stable local prefix (not global):

```text
$ npm install --prefix "C:/Users/mobinrgb/.local/share/rea-mcp" --no-audit --no-fund rea-agents@6.7.0
added 174 packages in 5m
real 5m38.127s
```

3. Changed the OpenCode `rea` command to direct node and added timeouts:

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

An initial edit produced invalid backslash escapes in the JSONC command array; it was corrected with forward-slash paths (valid on Windows and JSON-safe), then validated through OpenCode's resolved config and a live connection. The resolved config shows the legacy entry normalized under `mcp.servers`, with the per-server timeout expanded to `{startup, catalog, execution}`. Timeout units are milliseconds per the official OpenCode MCP documentation.

4. Reloaded the client and verified the connection.

### 2.4 After

```text
$ opencode mcp list    # cwd=D:/Desktop/Codes/Projects/netplus
✓ animorio   connected
✓ browse     connected
✓ rea        connected
✓ vibefarsi  connected
```

```text
timestamp=2026-12-02T19:17:58.259Z level=INFO message="mcp connected" server=rea tools=207
  directory="C:\\Users\\mobinrgb"
timestamp=2026-12-02T19:18:01.084Z level=INFO message="mcp connected" server=rea tools=207
  directory="D:\\Desktop\\Codes\\Projects\\netplus"
```

Live server identity via `tools.rea.binary_session`:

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

Caveat: `opencode mcp list` run from `/tmp` reported `No MCP servers configured`; run from the project directory it reports the four servers. The authoritative connection evidence is the project-directory run plus the successful REA tool calls.

---

## 3. Skill, CLI, doctor and capabilities

### 3.1 Skill

Loaded with the skill tool:

```text
Base directory: C:\Users\mobinrgb\.agents\skills\reverse-engineer-anything
name: reverse-engineer-anything
version: "42"
```

Doctor identity:

```json
{
  "installed_version": "42",
  "installed_tool_count": 207,
  "state": "aligned",
  "remediation": null
}
```

### 3.2 CLI version

```text
$ node <rea>/scripts/rea.mjs --version
6.7.0
EXIT=0
```

### 3.3 Doctor

```text
$ node <rea>/scripts/rea.mjs doctor --client opencode --json
EXIT=0
SIZE=12710 bytes
```

Key fields:

```json
{
  "healthy": true,
  "environment_healthy": false,
  "scope": {"mode": "explicit", "clients": ["opencode"], "providers": [], "skill": false, "target": null},
  "identity": {
    "cli_package_version": "6.7.0",
    "expected_skill_version": "42",
    "sdk": {"server": "2.3.1", "client_test": "2.3.1", "core": "2.3.1"},
    "catalog": {"counts": {"cli_commands": 153, "mcp_tools": 207, "mcp_prompts": 6}},
    "skill": {"installed_version": "42", "installed_tool_count": 207, "state": "aligned"},
    "live_server": {"state": "unknown", "remediation": "Call binary_session in the active client to inspect the running server identity."},
    "installations": {"paths": [], "state": "unknown"}
  }
}
```

Doctor cannot prove the active session is connected; `binary_session` was used for that. Doctor's `installations.paths` is empty because the local prefix install is neither global nor on PATH; this is expected.

### 3.4 Providers

`doctor` provider inspections:

| Provider | Configured | Available | Classification |
|---|---|---|---|
| Ghidra | false → true | false → true | first run missing; after user-local install: available (12.1.4, managed PE rejected; see 5.9) |
| IDA | false | false | `missing_analysis_engine` (`REA_IDA_MCP_CONFIG` unset) |
| JADX | false | false | `missing_analysis_engine` (`REA_JADX_MCP_JAR` unset) |
| Kuna | false | false | `missing_analysis_engine` (`REA_KUNA_COMMAND` unset) |
| Hopper | false | false | `missing_analysis_engine`; integration unsupported on win32 |

`capabilities --json`:

```text
$ node <rea>/scripts/rea.mjs capabilities --json
EXIT=0
SIZE=44347 bytes
```

Provider summary:

| Provider | Groups available | Notes |
|---|---:|---|
| `rea-artifact-graph` v1 | 2 of 3 | Apple asset catalogs require macOS |
| `rea-dotnet-static` v1 | 3 of 3 | Managed metadata parsing available |
| `sqlite` | 0 of 1 | Requires Node 24.15+/26; host is Node 22.20.0 |
| `native-macos` | 0 of 4 | Unsupported on Windows |

In the first pass no engine was installed. In the follow-up, Ghidra 12.1.4 + Temurin JDK 21 were installed user-local and checksum-verified; the Ghidra provider is available but rejects managed PE targets (see 5.9). Hopper/IDA/JADX/Kuna remain unavailable.

---

## 4. REA self-tests on owned/open-source artifacts

### 4.1 Owned JavaScript app

Created a synthetic 3-file ES module app in `C:/Users/mobinrgb/AppData/Local/Temp/rea-selftest-js`:

```text
index.js
lib/greeting.js
lib/flags.js
package.json
```

It prints `Hello, NetPlus!` and `verbose=on` when run. CLI:

```text
$ node <rea>/scripts/rea.mjs analyze-javascript-application <path> --json
EXIT=0
STDOUT=143698 bytes
STDERR=2707 bytes (progress JSON lines)
Evidence: ev_25cbc65dd8b35bc37cf6d5568818a7158eebcc7618da630b5462e01d9c08542e
```

Observed statistics:

```json
{"relevant_files":4,"parsed_javascript_files":3,"visited_ast_nodes":94,"findings":6,"parse_failures":0}
```

MCP equivalent:

```text
tools.rea.analyze_javascript_application({input_path, format:"directory", detail:"summary"})
Evidence: ev_9482fd07854be5e895adfb74f2dc5a707cc03fe1aeaa16818501fc0a9bd31f26
```

### 4.2 Open-source PE resources

Target: `C:/Program Files/Git/usr/bin/ls.exe` (GNU coreutils, GPL, open source), 149,479 bytes, SHA-256 `b4598158…4aa5`.

```text
$ node <rea>/scripts/rea.mjs inspect-pe-resources <path> --json
EXIT=0
STDOUT=2865 bytes
Evidence: ev_82a7979be881c61b54773ae1a5f63178a63f1f059e4734f021522cb3fdf3e959
```

Result: PE32+, machine 34404, one `RT_MANIFEST` resource, coverage `complete` (3 entries examined, 1 resource). This demonstrates portable PE resource inspection without a native engine.

MCP equivalent on the repaired connection:

```text
tools.rea.inspect_pe_resources({ path: "C:/Program Files/Git/usr/bin/ls.exe" })
Evidence: ev_776cafc9e3d7c6a0ba098b82c87d5ee10fdcf38a949e7c47a6150f715ee4eaba
SHA-256: b45981580702029cfeeffc8ca69e2a4d1e9c68914009e94c31ffec9cbc544aa5
Resources: 1 (RT_MANIFEST)
Coverage: complete (3 examined, 1 resource)
```

### 4.3 MCP tool calls

The live MCP session successfully served:

- `tools.rea.binary_session({})` — 207 tools, provider matrix, server identity.
- `tools.rea.analyze_javascript_application(...)` — Evidence `ev_9482fd07…`.
- `tools.rea.inspect_managed_artifact(...)` — callable for both TSplus bootstrappers (results below).
- `tools.rea.inspect_pe_resources(...)` — portable PE resource inventory of `ls.exe` (Evidence `ev_776cafc9…`).

Late in the session, a `binary_session` refresh timed out at 20 s while probing `inspect_apktool_client` (`windows_path_lookup`); a direct `inspect_pe_resources` call immediately afterward still succeeded with `ev_776cafc9…`, so the MCP connection remained usable. This is recorded as a probe-timeout caveat, not a connection failure.

The CLI `inspect-managed-artifact --detail summary --json` rejected `--detail` (`Unknown flag: --detail`, exit 1). The MCP tool accepts `detail: "summary"`; that route was used.

---

## 5. TSplus static analysis

All checks were read-only and non-executing. No payloads, icons or code were copied.

### 5.1 File identity and signatures

PowerShell (`Get-Item`, `Get-FileHash`, `Get-AuthenticodeSignature`, `VersionInfo`) exited 0, output 3,716 bytes:

```text
Setup-TSplus.exe
  SIZE=5228344  VERSION=19.50.0.0  PRODUCT=Setup  COMPANY=TSplus
  SHA256=B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7
  SIG=Valid
  SIGNER=CN=TSplus SAS, O=TSplus SAS, ... SERIALNUMBER=534 931 142, OID.2.5.4.15=Private Organization
  THUMBPRINT=9C2B63BA4C31C1E2AE8F81DAC857FEAC38E24EA0
  VALID=2026-05-04T16:35:34Z..2027-08-06T16:35:34Z
  TIMESTAMP=CN=DigiCert SHA256 RSA4096 Timestamp Responder 2026 1, O=DigiCert, Inc., C=US

Setup-TSplus-Security.exe
  SIZE=3463960  VERSION=7.5.0.0  PRODUCT=Setup  COMPANY=Remote Access World
  SHA256=33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897
  SIG=Valid
  SIGNER=CN=TSplus SAS ... (same thumbprint/validity/timestamp authority)

Setup-TSplus-2FA.exe
  SIZE=976  VERSION=(none)
  SHA256=59EF226E7FF4D91059C32A281F74CF5350C46D68B07E64EB5DEF33BE221CEBBD
  SIG=UnknownError
```

### 5.2 PE structure

Custom Node PE parser exited 0, output 4,992 bytes:

| Property | Setup-TSplus.exe | Setup-TSplus-Security.exe |
|---|---|---|
| PE offset / signature | 128 / `PE\0\0` | 128 / `PE\0\0` |
| Machine | `0x14c` (x86) | `0x14c` (x86) |
| Optional header | PE32 | PE32 |
| Sections | 3 | 3 |
| `.text` entropy | 7.967 | 7.9311 |
| Import | `mscoree.dll` | `mscoree.dll` |
| CLI runtime / flags | 2.5 / IL-only | 2.5 / IL-only |
| PDB | `Setup-TSplus.pdb` | `Setup-TSplus-Security.pdb` |
| Debug entries | CodeView, reproducible-build | CodeView, reproducible-build |
| Overlay / certificate table | 13,112 / 13,112 bytes | 13,080 / 13,080 bytes |

The certificate table exactly occupies the overlay. PE timestamps decode to 2080 and 2075; they are treated as reproducible-build values, not release dates. The Rich header was not present/validated.

### 5.3 REA PE resources

```text
$ node <rea>/scripts/rea.mjs inspect-pe-resources <Setup-TSplus.exe> --json
EXIT=0  STDOUT=7162 bytes
Evidence: ev_e772f22be34d04b35a2ea8af8e07d14f80f8a36f8d9c8f36d59fc28a37da4149

$ node <rea>/scripts/rea.mjs inspect-pe-resources <Setup-TSplus-Security.exe> --json
EXIT=0  STDOUT=7207 bytes
Evidence: ev_3daaf2e3b839bec0f78ce090a3408f322f2fa6e674dafbd6e9830f2aedd36dce
```

Both: PE32, machine 332, 6 resources, coverage `complete` (16 entries examined):

| Type | Name | Bytes | SHA-256 (first 12) |
|---|---:|---:|---|
| RT_ICON 3 | 1 | 253,992 | `0fd710fa4fb7` |
| RT_ICON 3 | 2 | 64,540 | `880699ae91de` |
| RT_ICON 3 | 3 | 9,640 | `f2d7b376440f` |
| RT_GROUP_ICON 14 | 32512 | 48 | `aab4d0eec0ef` (same in both) |
| RT_VERSION 16 | 1 | 844 / 912 | `f4ecfefb8f53` / `f6d1a2846d05` |
| RT_MANIFEST 24 | 1 | 2,853 | `b0f343e1c093` (same in both) |

Icon group metadata: 248×248, 125×125, 48×48, 32-bit, size matches. Icon payloads were not extracted.

### 5.4 Embedded manifest

The manifest is identical in both files (same SHA-256). Key content:

```xml
<requestedExecutionLevel level="requireAdministrator" uiAccess="false" />
<supportedOS Id="{e2011457-...}" />  <!-- Vista -->
<supportedOS Id="{35138b9a-...}" />  <!-- Windows 7 -->
<supportedOS Id="{4a2f28e3-...}" />  <!-- Windows 8 -->
<supportedOS Id="{1f676c76-...}" />  <!-- Windows 8.1 -->
<supportedOS Id="{8e0f7a12-...}" />  <!-- Windows 10 -->
```

It is a default Visual Studio .NET manifest with French template comments.

### 5.5 Managed metadata

MCP `inspect_managed_artifact` with `detail: "summary"` returned:

```text
Setup-TSplus.exe
  Evidence: ev_df49d7f167118ab142fd9f5e9ef027b6cb8ab9faa744c749f5e91de6b42d4a1e
  classification: malformed
  CLI: runtime 2.5, il-only, metadata-token 0x060000f7, metadata size 253,612
  issue: duplicate metadata stream #GUID at file offset 4,627,996

Setup-TSplus-Security.exe
  Evidence: ev_3a47e31d0c4989eb5d002eba494d685b2b565b4faca36e03b23c6a065f4544cd
  classification: malformed
  CLI: runtime 2.5, il-only, metadata-token 0x0600012d, metadata size 222,332
  issue: duplicate metadata stream #GUID at file offset 2,894,680
```

Assembly/module/reference/resource metadata was not admitted. No decompilation, metadata repair or protection bypass was attempted. The cause is not asserted.

### 5.6 Static strings

ASCII/UTF-16LE extraction (9,330 strings Remote Access; 6,341 Security; keyword hits 77 / 160) produced curated installer facts:

- `Setup._7zip.7z.exe`, `Setup._7zip.7z.dll` in both.
- Remote Access languages: `langch`, `languk`, `langfr`, `langgr`, `langes`, `langit`, `langdu`, `langtw`.
- Security languages: `lang_de`, `lang_nl`, `lang_zh-cn`, `lang_en`, `lang_fr`, `lang_es`, `lang_it`, `lang_zh-tw`.
- Remote Access: `RemoteAccessInstallation`, `RemoteAccessUpdate`, `AdvancedSecurityEmbeddedInstallation`, `AdvancedSecurityEmbeddedUpdate`.
- Security: `DownloadAndInstall`, `DownloadSetup`, `BaseSetupUrl`, `downloadSetupUrl`, `downloadSetupFolder`, `downloadSetupPath`, `UpdateRegion`, `updateCode`, `IsUpdate`, `TryEnableTls12`, `TryEnableTls13`, `SecurityProtocolHelper`.
- Security: `LicenseFilePath`, `LicenseControl`, `Setup.ProxyConfigControl.resources`, `flowLayoutPanelProxySettings`, `SetupConfiguration`, `getTSplusCodeFor`, `RemoteSetupFilename`, `LocalSetupFilename`.
- Security slide resources: `SlideKnownAttackersAutoBlocked`, `SlideStopBruteForceLoginsCold`, `SlideOneAppTotalCoverage`, `SlideControlAccessByTime`, `SlideTieUsersToTheirDevices`, `SlideStopEncryptionAttacksInstantly`, `SlideLimitLoginsByCountry`.
- Security registry key names: `DigitalRiverRegistryKey`, `RdsToolsRegistryKey`, `JwtsRegistryKey`, `knightRegistryKey`. No values were read.

No installer download URL was exposed by the filtered strings beyond certificate-chain URLs. The managed metadata limitation means deeper configuration strings were not recovered, and no attempt was made to bypass it.

### 5.7 Two-Factor download

```text
File: Setup-TSplus-2FA.exe
Size: 976 bytes
SHA-256: 59EF226E7FF4D91059C32A281F74CF5350C46D68B07E64EB5DEF33BE221CEBBD
Format: HTML, not PE
Title: "Object not found!"
Body: Apache 404 error page from dl-files.com
```

It must not be executed.

---

### 5.8 Portable tools on all three installers

The following were run through the live REA MCP server. All are static, read-only and non-executing.

| File | Tool | Evidence / result |
|---|---|---|
| Setup-TSplus.exe | `inspect_pe_resources` | `ev_3aa08e06d4f61ee64d9b96f6f41fda6c50f11988251b43632bbd9fc3a7eeba3d`; PE32, 6 resources, complete (16 examined) |
| Setup-TSplus.exe | `inspect_go_binary` | `ev_aaf7b406d122f5d6c48a8b6a036eac8fc68fdb87b34554b5ddeba2ad604de0fe`; PE/i386; no Go build-info record found |
| Setup-TSplus.exe | `inspect_rust_binary` | `ev_f53bf1896bd41b07c1e3380225505c1611dc53e60ab6b942b3c267836350775a`; PE/i386; no `.dep-v0` section |
| Setup-TSplus-Security.exe | `inspect_pe_resources` | `ev_e7a38835213a0e4bdeaa52a8f4399303c6e96f472bebe6f70c9b790953eac01f`; PE32, 6 resources, complete (16 examined) |
| Setup-TSplus-Security.exe | `inspect_go_binary` | `ev_ae925c997fed36a5cafbedb33bfe9115da01088852969ae542ee876231816e84`; PE/i386; no Go build-info record found |
| Setup-TSplus-Security.exe | `inspect_rust_binary` | `ev_c97f381efe302f700b11fa818e5e48bd6b8535160dafcd98fed59eb6bd2d58d7`; PE/i386; no `.dep-v0` section |
| Setup-TSplus-2FA.exe | `inspect_pe_resources` | `invalid_request`: Expected an MZ PE image |
| Setup-TSplus-2FA.exe | `inspect_go_binary` | `unsupported_target`: Only ELF, PE, and thin Mach-O native images are supported |
| Setup-TSplus-2FA.exe | `inspect_rust_binary` | `unsupported_target`: Only ELF, PE, and thin Mach-O native images are supported |

The CLI `inspect-pe-resources` Evidence IDs (`ev_e772f22b…`, `ev_3daaf2e3…`) and the MCP Evidence IDs above are separate records for the same artifacts. No Go or Rust build metadata was found; that is a bounded negative result, not proof of language or compiler. The 2FA file is an HTML 404 page, so every PE/native tool rejects it.

### 5.9 Ghidra 12.1.4 install and retry

- **Install:** official GitHub release `Ghidra_12.1.4_build`, asset `ghidra_12.1.4_PUBLIC_20260921.zip`, 569,649,598 bytes, SHA-256 `ddac49f903da9d5bac833e5cc79395098b9c33cfd3279be5f31bd00387d2d4db` (match). Temurin JDK `21.0.13.1+2`, 205,447,663 bytes, SHA-256 `bbebea1469996b276683c9299c227b294f85c847039c82633218186a4ad4fbf2` (match). Installed user-local under `C:/Users/mobinrgb/.local/share/ghidra/ghidra_12.1.4_PUBLIC` and `C:/Users/mobinrgb/.local/share/jdk21/jdk-21.0.13.1+2`. Ghidra download 14m54s; JDK 4m48s; total install 22m41s.
- **Provider:** with `GHIDRA_INSTALL_DIR` and `JAVA_HOME` set, `doctor` reports Ghidra configured/available, provider 12.1.4, Java 21.0.13.1, headless and native decompiler present. The first `capabilities` run reported `runtime_unavailable` because the host injects `JDK_JAVA_OPTIONS`/`JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS`; unsetting them for the one-off run produced `available`.
- **Installer retry:** `analyze Setup-TSplus.exe --provider ghidra --format json` exited 1 in 36.7 s: `capability_unavailable` / `unsupported_provider`, selection reason `target_unsupported`, rejection `managed_target_unsupported` (`Windows Ghidra P0 accepts native PE applications and DLLs; managed or unclassified PE targets are unsupported.`). No `binary_overview`, Evidence ID or decompilation.
- **Native control:** `ls.exe` (GPL) and `true.exe` (GPL) were admitted and imported by Ghidra, but both exceeded the 330 s `REA_GHIDRA_STARTUP_TIMEOUT_MS` deadline (347 s and 392 s wall time). No completed native analysis Evidence was produced.
- **Evidence:** `research/evidence/rea-2026-12-02/ghidra-attempt.json` and the raw doctor/capabilities/error outputs in `research/evidence/rea-2026-12-02/ghidra/`.
- **Persistent MCP:** the active OpenCode MCP server was not restarted with Ghidra env vars; Ghidra was used in one-off CLI runs only. The MCP session still exposes 207 portable tools but not the Ghidra provider.

## 6. Runtime blocker checks

```text
Get-VM:                                  0 rows
C:\ProgramData\...\Virtual Machines:     does not exist
WindowsSandbox.exe:                      absent
Hyper-V vmms/vmcompute:                  running
RAM:                                     7.93 GB
Windows media:                           none found
Other ISO:                               D:\Downloads\archlinux-2026.08.01-x86_64.iso (unrelated)
Install dirs (Program Files/ProgramData/C:\TSplus):  none
Uninstall entries / processes / services / tasks:    0
Prefetch readable:                       false (requires elevation)
```

The signed bootstrappers were **not executed**. No TSplus runtime behavior, UI, security-control behavior or performance was observed. Runtime analysis is **BLOCKED**; `.project-state/BLOCKERS.md` B-01 remains in force.

---

## 7. Commands not run

- `rea setup ...` or any configuration-writing REA command (OpenCode config was edited directly, with backup).
- No Hopper/IDA/JADX/Kuna installation. Ghidra 12.1.4 + Temurin JDK 21 were installed user-local as explicitly requested and checksum-verified.
- `npm install -g rea-agents`.
- `Setup-TSplus.exe`, `Setup-TSplus-Security.exe`, or `Setup-TSplus-2FA.exe`.
- `rea analyze`, `decompile`, `function`, or any native-code inspection of the TSplus binaries.
- Any license/activation change, trial bypass, or protected-internals inspection.
- Any TSplus runtime capture, UI walkthrough, network capture or performance measurement.

---

## 8. Exit/status summary

| Command | Exit | Meaning |
|---|---:|---|
| `npm install --prefix ... rea-agents@6.7.0` | 0 | Local pinned install; 174 packages in 5m |
| `node <rea>/scripts/rea.mjs --version` | 0 | 6.7.0 |
| `node <rea>/scripts/rea.mjs doctor --client opencode --json` | 0 | Skill/registration aligned; first run native providers missing, later Ghidra available |
| `node <rea>/scripts/rea.mjs capabilities --json` | 0 | Portable provider report |
| `opencode mcp list` (project cwd) | 0 | `rea connected` |
| `tools.rea.binary_session` | — | 207 tools; server identity verified |
| `analyze-javascript-application` (owned app) | 0 | Evidence `ev_25cbc65d…` |
| `inspect-pe-resources` (`ls.exe`, CLI) | 0 | Evidence `ev_82a7979b…` |
| `inspect_pe_resources` (`ls.exe`, MCP) | — | Evidence `ev_776cafc9…` |
| `inspect_go_binary` (RA/SEC) | — | Evidence `ev_aaf7b406…` / `ev_ae925c99…`; no Go build-info |
| `inspect_rust_binary` (RA/SEC) | — | Evidence `ev_f53bf189…` / `ev_c97f381e…`; no `.dep-v0` |
| `inspect_pe_resources` (2FA) | — | `invalid_request`: not an MZ PE image |
| Ghidra 12.1.4 install (Ghidra + JDK 21) | 0 | Checksums verified; provider `available` |
| `analyze Setup-TSplus.exe --provider ghidra` | 1 | `managed_target_unsupported`; no Evidence |
| `analyze ls.exe/true.exe --provider ghidra` | 1 | `provider_timeout` at 330 s; no completed Evidence |
| `inspect-pe-resources` (TSplus RA) | 0 | Evidence `ev_e772f22b…` |
| `inspect-pe-resources` (TSplus Security) | 0 | Evidence `ev_3daaf2e3…` |
| `inspect-managed-artifact --detail` (CLI) | 1 | `Unknown flag: --detail`; MCP route used |
| `inspect_managed_artifact` (MCP) | — | Metadata `malformed`; Evidence IDs recorded |
| PowerShell identity/signature script | 0 | Hashes/signatures match recorded evidence |
| Node PE metadata parser | 0 | PE32/.NET/3 sections/overlay=cert table |
| PowerShell trace script | 0 | No install traces; no VMs |
| VM/media check | 0 | No Windows VM/media; only Arch Linux ISO |

**Conclusion:** REA tooling is installed and the MCP connection is repaired. Static TSplus metadata/resources/strings were analyzed lawfully. Ghidra 12.1.4 is available for native PE but rejects the managed TSplus PE with `managed_target_unsupported`; native controls timed out at 330 s. TSplus runtime behavioral analysis remains **BLOCKED** by the absence of an isolated Windows VM/media.

---

## 9. Evidence paths

- `research/evidence/rea-2026-12-02/doctor-opencode.json`
- `research/evidence/rea-2026-12-02/capabilities.json`
- `research/evidence/rea-2026-12-02/mcp-list.txt`
- `research/evidence/rea-2026-12-02/selftests.json`
- `research/evidence/rea-2026-12-02/tsplus-static.json`
- `research/evidence/rea-2026-12-02/tsplus-static-strings.json`
- `research/evidence/rea-2026-12-02/runtime-environment.json`
- `research/evidence/rea-2026-12-02/portable-tools.json`
- `research/evidence/rea-2026-12-02/ghidra-attempt.json`
- `research/evidence/rea-2026-12-02/ghidra/`
- `research/REA_TOOLCHAIN.json`
- `research/REA_SETUP_REPORT.md`
- `research/REA_CAPABILITIES.md`
- `research/reports/TSPLUS_ANALYSIS.md`
- `research/reports/TSPLUS_RUNTIME_BEHAVIOR.md`
- `research/reference-features.json`
