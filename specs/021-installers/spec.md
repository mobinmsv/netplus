# Feature Specification: Installers and Deployment

**Feature Branch:** `021-installers`  
**Status:** PARTIAL — UNSIGNED BUILD-ONLY SERVER EXE AND HOST-AGENT MSI; SIGNING/CLEAN-VM ACCEPTANCE BLOCKED  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 installer work: build an Inno Setup server installer and a WiX host-agent MSI from the release bundle, with dry-run/bootstrap evidence. No clean-VM install or signing is claimed.

## Summary

Windows host-agent installer, Electron installers, control-plane deployment package and uninstallers. Phase 4 produced two new unsigned artifacts:

- `installer/windows/NetPlus-Server-Setup-x64.exe` (Inno Setup)
- `installer/windows/NetPlus-Host-Agent-x64.msi` (WiX 5, demand-start WinSW service)

Both are **BUILD ONLY / UNSIGNED**. They were compiled with the real payload and tested with build-time/dry-run checks, but not installed as services on a clean machine, not signed, and not production-ready.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Build a server installer and host-agent MSI (Priority: P1)

A release engineer runs the installer build against the existing release bundle and gets a server EXE and host-agent MSI with hashes and a manifest.

**Why this priority:** Reproducible installation is a constitution requirement; the build path must exist before clean-machine acceptance.

**Independent Test:** `installer/windows/BUILD_EVIDENCE.md`, `installer/windows/SHA256SUMS`, `installer/windows/installer-manifest.json`; Inno/WiX compile logs and a `sha256sum -c` check.

**Acceptance Scenarios:**

1. **Given** the release bundle and the staged tools, **When** `installer/windows/build-installers.ps1 -ReuseDeps` runs, **Then** it compiles both installers and writes `SHA256SUMS` and `installer-manifest.json`.
2. **Given** the built artifacts, **When** their SHA-256 values are checked, **Then** they match the recorded values.
3. **Given** the MSI, **When** it is administratively extracted, **Then** the agent, portable Node, hoisted `node_modules`, WinSW and scripts are present and the service rows exist.

**Evidence values for this build:**

- Server EXE: 65,508,263 B, SHA-256 `01b999da67c8c7d4546899722141ef6623431b2bf4aecfc2d27d64ff9e104521`, Authenticode `NotSigned`.
- Host MSI: 53,237,518 B, SHA-256 `56cf645ff410e8216771e19e23009199008e8f273eaf328929f57a19ade05886`, Authenticode `NotSigned`.

---

### User Story 2 - Dry-run server configuration and bootstrap (Priority: P1)

An administrator validates `.env`/service XML/Caddyfile generation and the bootstrap helper without installing services or touching the product database.

**Why this priority:** It catches configuration/migration defects before a service install.

**Independent Test:** `installer/windows/BUILD_EVIDENCE.md`: disposable `netplus_installer_test` database create/migrate/seed; packaged API `GET /health` returns 200; `install-server.ps1 -DryRun` writes `.env`/WinSW XML/Caddyfile; PowerShell AST parse passes.

**Acceptance Scenarios:**

1. **Given** a disposable database, **When** the bootstrap helper runs `--create-database`, `--migrate` and `--seed`, **Then** the admin is created and the database is isolated from the product DB.
2. **Given** the dry-run switch, **When** `install-server.ps1 -DryRun` runs, **Then** it writes config/service files without installing services.
3. **Given** the packaged API, **When** it starts from the hoisted tree, **Then** `/health` returns 200.

---

### User Story 3 - Clean-VM service install, signing and upgrades (Priority: P2) — BLOCKED

An administrator installs the signed server/host MSI on a clean Windows VM, starts the services, enrolls the agent, logs in through HTTPS, upgrades and rolls back.

**Why this priority:** This is the actual production acceptance and is not done.

**Independent Test:** None. No clean Windows VM install, service start/stop, HTTPS browser login, upgrade/rollback or Authenticode verification exists.

**Acceptance Scenarios:** Not achievable in this environment. Keep the artifacts labelled `UNSIGNED/BUILD_ONLY` and the blocker visible.

### Edge Cases

- PostgreSQL 14+ is a prerequisite and is not bundled.
- The server installer's HTTP mode runs the API with `NODE_ENV=development` because production refuses `COOKIE_SECURE=false`; HTTP is explicitly insecure.
- Caddy's internal CA is not trusted unless the installer checkbox is used.
- Services run as LocalSystem by default; a dedicated low-privilege account is not configured.
- Host-agent enrollment is a post-install step; the MSI does not prompt for a token.
- Uninstall keeps data under `C:\ProgramData\NetPlus` intentionally.
- The hoisted dependency tree is installed from the HEAD lockfile, not a minimized per-app set.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Build scripts MUST produce a server installer and host-agent MSI from the release bundle without modifying the live workspace dependencies.
- **FR-002**: Build scripts MUST write SHA-256 sums and an installer manifest with signed status.
- **FR-003**: Server installer MUST collect install directory, bind address, hostname/port, PostgreSQL URL, admin credentials, HTTPS mode/port/cert paths and optional service/firewall/CA steps.
- **FR-004**: Post-install MUST write an ACL-restricted `.env`, a random session secret, WinSW XML and a Caddyfile; it MUST delete temporary wizard config containing the admin password.
- **FR-005**: Host-agent MSI MUST register a demand-start WinSW service and provide separate configure/enroll/uninstall scripts.
- **FR-006**: Host-agent enrollment MUST run as the service account, write DPAPI-protected config and remove the one-time token from service XML.
- **FR-007**: Installers MUST NOT claim signed, clean-VM or production-ready status; Authenticode `NotSigned` MUST be recorded.
- **FR-008**: Uninstall MUST remove the service/files as designed and MUST document retained data.
- **FR-009**: Clean-VM install, service start/stop, HTTPS browser login, upgrade/rollback and Authenticode signing MUST remain visibly blocked until performed.
- **FR-010**: The Electron client installers are existing unsigned artifacts and are not rebuilt by this work.

### Key Entities

- **installer manifest**: schema version, product/version, release type, build-only/signed flags, tools, artifact hashes, tested/not-tested lists, blockers.
- **server installer**: Inno Setup EXE with payload, Caddy, WinSW, bootstrap and install scripts.
- **host-agent MSI**: WiX per-machine MSI with agent, portable Node, hoisted `node_modules`, WinSW and configure scripts.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Both installers compile with the real payload; `SHA256SUMS` matches.
- **SC-002**: The host MSI administratively extracts 8,273 files and contains the expected demand-start service rows.
- **SC-003**: The bootstrap helper creates/migrates/seeds a disposable database; packaged API `/health` returns 200; dry-run writes config without installing services.
- **SC-004**: Authenticode reports `NotSigned` for both artifacts.
- **SC-005**: No clean-VM install, service start/stop, HTTPS login, upgrade/rollback or signing acceptance is claimed.

## Assumptions

- The release bundle under `release/` already exists.
- Build tools are staged under `.data/installer-tools/` (Inno Setup 7.1.1, WiX 5.0.2, .NET 8, Node 22, WinSW 2.14.2, Caddy 2.11.9).
- The build runs on Windows 10/11 x64; no elevation is required to build.
- PostgreSQL 14+ is provided by the operator.
- A real Authenticode certificate and a clean Windows VM are not available.

## Security and constraints

- **Unsigned disclosure:** never describe the artifacts as signed or production-ready.
- **Secrets:** admin password stays in temporary wizard config only and is deleted; token is not in MSI properties/logs.
- **Least privilege:** LocalSystem is the current default and is a documented gap.
- **TLS:** Caddy internal CA is optional/trust-on-checkbox; HTTP mode is explicitly insecure.
- **No silent DB writes:** bootstrap uses the configured/disposable database and the installer reports failures.
- **No clean-VM claim:** build/dry-run checks are not installation acceptance.

## Acceptance evidence

- `installer/windows/README.md`
- `installer/windows/BUILD_EVIDENCE.md`
- `installer/windows/SHA256SUMS`
- `installer/windows/installer-manifest.json`
- `installer/windows/BUILD_ONLY.txt`
- `docs/MULTI_AGENT_EXECUTION_REPORT.md` (I-INSTALL)

## Acceptance rule

This feature may only be marked `COMPLETE` when a clean-VM install, service lifecycle, HTTPS login, upgrade/rollback and Authenticode signing are accepted with real evidence. The current status is `PARTIAL — UNSIGNED/BUILD_ONLY`; blocked items remain visible.
