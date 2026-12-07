# Phase 6 security posture evidence — 2026-12-07

Read-only capture from the Windows 11 Pro development host (build 22000, non-elevated).
No Defender preference, firewall profile/rule, service or policy was changed.

## Files

- `host-posture.json` — baseline from `scripts/security/audit-security-posture.ps1`
  (machine name, user name and exclusion data removed).
- `endpoint-firewall.json` — output of the API service providers
  (`endpointProtectionProvider.readStatus()` and `firewallProvider.readStatus()`).

## Commands

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File scripts/security/audit-security-posture.ps1 `
  -OutFile .data/phase6/security-posture.json

$env:NETPLUS_FIREWALL_PORT="18020"
node --import tsx .data/phase6/probe-services.mts
```

## Result

- Windows Defender: service running, real-time/antivirus/antispyware/behaviour/IOAV/on-access/NIS
  enabled, tamper protection enabled, running mode `Normal`, signature age 5 days.
- Controlled Folder Access and Network Protection: disabled. No ASR rules configured.
  Exclusions are not collected. The API state is therefore `degraded`, not `protected`.
- Third-party antivirus: SecurityCenter2 reports only Windows Defender.
- Firewall: Domain, Private and Public profiles enabled and effective inbound default `Block`.
  Two inbound NetPlus rules on TCP 18020:
  `NetPlus Beta (TCP 18020)` on profile `Any`, remote `LocalSubnet`
  (drift: broad profile); `NetPlus Server (TCP 18020)` on `Domain, Private`,
  remote `Any`, primary status `Inactive` (drift: remote Any and latent). Neither is
  the canonical `NetPlus Managed (TCP 18020)`, and logging is disabled on all profiles.
- The API reports on-demand drift only; it cannot mutate rules and does not claim enforcement. The evidence explicitly set `NETPLUS_FIREWALL_PORT=18020`; the provider default is now the API `PORT` (8080), not a hardcoded 18020.
- Browser key check: `pnpm e2e:device-key` — 1 passed in real Chrome; the private key
  is non-extractable, the public JWK is exactly `kty/crv/x/y`, and the signature verifies
  over `netplus-device-v1\n<challenge>`.

## Limits

- This is host-local status, not an EDR tenant/integration, not detection/response validation and
  not a ransomware guarantee.
- GPO precedence, local administrator edits, firewall history and scheduled drift alerting are
  not covered.
- The host is the control-plane build host; fleet/agent-reported posture does not exist yet.
