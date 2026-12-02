# REA setup and availability report

**Date:** 2026-12-02 (Asia/Tehran)  
**Scope:** NetPlus / TSplus reference research  
**Method:** loaded the installed `reverse-engineer-anything` skill, ran the pinned REA CLI (`npx -y rea-agents@6.7.0`) read-only, checked the OpenCode MCP registration and live client status, and inspected provider diagnostics. No configuration was written and no analysis engine was installed.

## Executive summary

| Layer | Status | Evidence | Consequence |
|---|---|---|---|
| REA skill | **PRESENT — loaded and aligned** | Skill `reverse-engineer-anything` v42; doctor `identity.skill.state = aligned`, 207 tools | The workflow instructions are available in this session |
| REA CLI | **PRESENT — via npx, not global** | `npx -y rea-agents@6.7.0 --version` → `6.7.0`; `command -v rea` empty | CLI can be invoked on demand; no persistent `rea` command on PATH |
| MCP registration | **REGISTERED — aligned** | OpenCode config contains enabled `rea` local server; doctor registration state `aligned` | Configuration is correct |
| MCP connection (active NetPlus session) | **NOT CONNECTED — failed** | `opencode mcp list` → `✗ rea failed: Request timed out`; no REA tools in session; `netplus` failure in OpenCode log | REA MCP tools cannot be used in this session right now |
| MCP usable in active session | **NO** | No REA namespace/tools in the session catalog; `search("rea")` returned zero items | MCP route unavailable until the client reconnects |
| MCP server itself | **OPERATIONAL standalone** | Direct stdio initialize + `tools/list` → `rea@6.7.0`, 207 tools, protocol `2024-11-05` | The server itself works; the observed failure is in the client connection/startup path |
| Portable providers | **PARTLY AVAILABLE** | `capabilities`: artifact graph 5/6 operations, .NET static 3/3; PE-resource tool advertised | Some engine-free static inspection is possible |
| Native analysis providers | **ABSENT** | Doctor: Hopper, Ghidra, IDA, JADX, Kuna all unconfigured/unavailable; environment variables unset | Native decompilation/function analysis is not possible |
| Runtime TSplus behavioral analysis | **BLOCKED** | No isolated VM; no installer execution; no native engine; no connected MCP | No runtime behavior, UI, security, or performance claim can be made |

**Bottom line:** REA is installed and its server works, but the OpenCode client does not have a usable REA connection in this workspace, and the native analysis stack is not provisioned. The TSplus research remains documentation/evidence-based only.

## 1. What was verified

### 1.1 Skill

- Installed at `C:\Users\mobinrgb\.agents\skills\reverse-engineer-anything`.
- Skill metadata: `name: reverse-engineer-anything`, `version: "42"`.
- Loaded successfully in this session using the skill tool.
- Doctor reports `installed_version: 42`, `installed_tool_count: 207`, `state: aligned`, and `expected_skill_version: 42`.

This confirms the skill itself is present and matches the pinned CLI's expected tool catalog. It does **not** prove that the MCP server is connected to the active session.

### 1.2 CLI

- `rea` is **not** a globally installed command and is **not on PATH**.
- The pinned package works through npx: `npx -y rea-agents@6.7.0`.
- Observed version: `6.7.0`.
- Doctor reports 153 CLI commands, 207 MCP tools, 6 MCP prompts, and SDK versions `server/client_test/core = 2.3.1`.
- The CLI successfully ran `--version`, `--help`, `doctor --client opencode --json`, and `capabilities --json`.

The npx cache contains both `rea` and `rea.cmd` shims under `C:\Users\mobinrgb\AppData\Local\npm-cache\_npx\a1722018f28f9df2\node_modules\.bin\`. Doctor labels this `installations.state: "multiple"`; both are shims in the same cache, not independent global installations.

### 1.3 MCP registration

The OpenCode global configuration `C:\Users\mobinrgb\.config\opencode\opencode.jsonc` registers a local MCP server named `rea`:

```json
"rea": {
  "type": "local",
  "command": [
    "cmd.exe", "/d", "/c",
    "npx", "-y", "rea-agents@6.7.0", "mcp"
  ],
  "enabled": true
}
```

Doctor reports this registration as `aligned` and identifies the same config path. There is no evidence of a malformed or stale registration.

### 1.4 MCP client connection

The live client status is the critical distinction:

```text
$ opencode mcp list
✓ animorio   connected
✓ browse     connected
✗ rea        failed: Request timed out
✓ vibefarsi  connected
```

The OpenCode log records an earlier failed connection attempt for this workspace (and `opencode mcp list` still reports the same status):

```text
timestamp=2026-12-02T08:16:43.287Z level=WARN message="mcp connect failed" server=rea
  status.status=failed status.error="Request timed out"
  directory="D:\\Desktop\\Codes\\Projects\\netplus"
```

`opencode mcp list` may report cached status; the active session's tool catalog has no REA namespace or tools, and a global tool search for `rea` returned zero items. Therefore, even though the registration is correct, **REA MCP tools are not usable in this NetPlus session**.

A different workspace did connect successfully earlier the same day:

```text
timestamp=2026-12-02T11:46:25.727Z level=INFO message="mcp connected" server=rea tools=207
  directory="D:\\Desktop\\Projects\\hutter1"
```

This is evidence that the server can work with the same client, and that the NetPlus failure is a connection/timing failure rather than a permanent registration error.

### 1.5 MCP server standalone

To isolate the server from the OpenCode client, the exact registration command was started over stdio and initialized with JSON-RPC:

```text
INITIALIZE_OK server={"name":"rea","version":"6.7.0"} protocol=2024-11-05
TOOLS_COUNT=207
HAS_OPEN_BINARY=true
HAS_INSPECT_PE_RESOURCES=true
HAS_ANALYZE_JS=true
PROBE_EXIT=0
```

A timing probe measured:

```text
INITIALIZE_MS=46439 server=rea@6.7.0
TOOLS=207
TOOLS_LIST_MS=49773
EXIT=0
```

**Observation:** the server initializes and advertises 207 tools. **Inference:** the ~46-second npx cold-start exceeds the client's observed connection span of roughly 36–40 seconds in the log, which is consistent with `Request timed out`. This is a startup-latency problem, not evidence of a broken server or a wrong package version.

No remediation was applied in this read-only task. Potential fixes, if authorized later:

1. Reduce MCP startup latency by preinstalling/pinning a `rea` executable on PATH instead of invoking `npx` for every client start.
2. Increase the OpenCode MCP startup/connection timeout if the client supports it.
3. Restart OpenCode and verify that `opencode mcp list` shows `rea connected` and that REA tools appear in the session.
4. Re-run `doctor --client opencode --json` after any authorized configuration change.

Engine installation is a separate decision and was not attempted.

## 2. Provider and engine status

Doctor's provider/engine checks:

| Provider | Configured | Available | Reason |
|---|---|---|---|
| Hopper | false | false | `HOPPER_LAUNCHER_PATH` unset; doctor classifies Hopper as `missing_analysis_engine` |
| Ghidra | false | false | `GHIDRA_INSTALL_DIR` not set |
| IDA | false | false | IDA MCP registration not configured |
| JADX | false | false | `REA_JADX_MCP_JAR` unset |
| Kuna | false | false | `REA_KUNA_COMMAND` unset |

Environment checks found all REA provider variables unset (`GHIDRA_INSTALL_DIR`, `HOPPER_LAUNCHER_PATH`, `REA_IDA_MCP_CONFIG`, `REA_JADX_MCP_JAR`, `REA_KUNA_COMMAND`, etc.). PATH checks found no `ghidra`, `ghidraRun`, `analyzeHeadless`, `hopper`, `rizin`, `cutter`, `jadx`, `apktool`, `tshark`, `sigrok-cli`, `wabt`, or `wasm2wat`. Java is present, but Ghidra itself is absent.

The `capabilities --json` report lists four provider records available to this installation:

| Provider | Operations | Available | Meaning |
|---|---:|---:|---|
| `native-macos` | 9 | 0 | Unsupported on Windows |
| `rea-artifact-graph` | 6 | 5 | Portable artifact inventory; Apple asset catalogs unsupported here |
| `rea-dotnet-static` | 3 | 3 | Managed PE/CLI static metadata inspection |
| `sqlite` | 1 | 0 | Requires Node 24.15+/26; host is Node 22.20.0 |

The unconfigured native providers (Hopper/Ghidra/IDA) do not appear in this `capabilities` list; doctor is the authoritative check for their absence. Portable static inspection does **not** provide native decompilation or function-level analysis.

## 3. Reference-artifact status

The reference bootstrappers were re-verified read-only:

- `Setup-TSplus.exe`: 5,228,344 bytes, version `19.50.0.0`, SHA-256 `B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7`, Authenticode `Valid`, signer `CN=TSplus SAS`.
- `Setup-TSplus-Security.exe`: 3,463,960 bytes, version `7.5.0.0`, SHA-256 `33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897`, Authenticode `Valid`, signer `CN=TSplus SAS`.
- `Setup-TSplus-2FA.exe`: 976 bytes, no file version, Authenticode `UnknownError`, SHA-256 `59EF226E7FF4D91059C32A281F74CF5350C46D68B07E64EB5DEF33BE221CEBBD`. This is not a valid installer response; it must not be executed.

The files are excluded from Git by the `*.exe` rule and the `research/reference-products/*` rule (with the README exception). No TSplus install directories, uninstall entries, services, or processes were found. The Windows services matched by a broad name query were built-in RAS services, not TSplus.

## 4. Why TSplus runtime analysis is still BLOCKED

Runtime behavioral analysis requires all of the following; none of the required execution conditions is met:

1. **An authorized isolated Windows environment.** This host has no VM (`Get-VM` returned no rows), 7.9 GB RAM, and Windows 11 Pro 10.0.22000. The TSplus trial must not be installed on this production workstation.
2. **Installer execution.** The signed bootstrappers are present but were not executed. No TSplus installation traces were found in the checked locations.
3. **A native analysis provider, if static decompilation were attempted.** Hopper, Ghidra, and IDA are all absent, so even engine-based static analysis is unavailable through REA.
4. **A connected REA MCP session, if MCP tools were to be used.** The OpenCode client currently reports `rea failed: Request timed out`; the active session has no REA tools.
5. **Authorization for proprietary implementation inspection.** Even where static tooling exists, this task intentionally did not inspect protected internals or copy proprietary code.

Consequently:

- No TSplus runtime behavior was observed.
- No TSplus UI screenshots or workflow recordings were produced.
- No TSplus performance measurement exists.
- No TSplus decompilation or function analysis was performed.
- No REA Evidence record was produced by this task for TSplus.

The feature inventory remains documentation/evidence-based, as recorded in the TSPLUS research reports and `.project-state/BLOCKERS.md` B-01.

## 5. Safety and non-actions

- No `rea setup` run, no dry-run, no configuration write.
- No Hopper/Ghidra/IDA/JADX/Kuna installation.
- No global npm installation.
- No TSplus installer execution.
- No license, activation, trial-restriction, or Windows security bypass.
- No proprietary code, assets, or internals copied.
- No network exposure or production setting changed.

The only repository writes were the research files requested by this task; temporary diagnostic scripts/outputs were confined to the system temp directory.

## 6. Recommended next actions

**For REA connectivity (requires approval; not done here):**

1. Decide whether to keep the npx-based MCP launch or preinstall a pinned CLI on PATH.
2. If changing configuration, prepare a read-only `npx -y rea-agents@6.7.0 setup --client opencode --dry-run --json` plan first and review the exact paths, backups, and skill replacement.
3. Restart OpenCode, then verify `opencode mcp list` shows `rea connected` and the session exposes REA tools.
4. Re-run `doctor --client opencode --json`.

**For TSplus research (requires an isolated lab):**

1. Provision an authorized Windows Server 2022/2025 VM snapshot with a 5-user trial and synthetic users/groups.
2. Install the signed bootstrappers only inside that isolated VM.
3. Execute the workflow matrix in `research/reports/TSPLUS_WORKFLOWS.md` and record actual evidence.
4. Only then update parity/performance claims with measured results.

## 7. References

- `research/REA_CAPABILITIES.md`
- `research/REA_TOOLCHAIN.json`
- `research/REA_EXECUTION_LOG.md`
- `research/evidence/reference-products.json`
- `research/reports/TSPLUS_ANALYSIS.md`
- `.project-state/BLOCKERS.md` (B-01)
- `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`
