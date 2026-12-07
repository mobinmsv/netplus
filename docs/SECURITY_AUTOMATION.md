# Security automation (Phase 6)

Reusable, read-only audit automation for the security posture surfaces. No
script here disables Defender, Windows Firewall, services or policy.

## Baseline audit

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File scripts\security\audit-security-posture.ps1 `
  -OutFile .data\phase6\security-posture.json
```

The JSON records OS/build, elevation, Defender service state, Defender
real-time/tamper/NIS/signature/CFA/NP/ASR status, firewall profiles, NetPlus
rules, and the Defender operational log state. It is safe to run as a normal
user; fields that require elevation are reported as unavailable, not bypassed.

The API readback is stricter than the raw audit script:

- Defender returns `state: protected|degraded|at_risk|unknown`. This host is
  `degraded` (CFA/NP off, no ASR rules), not "protected". Exclusions are not
  collected. Empty/partial PowerShell output fails closed as `unknown`.
- Firewall reads the effective `ActiveStore`, joins port/address filters per
  rule, and reports remote `Any`, broad/unusual profiles, duplicates, a missing
  canonical managed rule, inactive/latent rules, GPO-owned rules, disabled
  logging, `AllowInboundRules`/`AllowLocalFirewallRules` overrides and port
  mismatches. It is an on-demand check, not enforcement or alerting.

## Managed firewall rule (installer/lab only)

`scripts/windows/netplus-firewall-policy.ps1` is the **only** mutation path:

```powershell
# read-only plan (uses the local PersistentStore; port is explicit here)

powershell -File scripts/windows/netplus-firewall-policy.ps1 -Action Plan

# elevated, explicit, Domain/Private, LocalSubnet, edge traversal blocked
powershell -File scripts/windows/netplus-firewall-policy.ps1 `
  -Action Apply -Execute -Port 18020

# elevated rollback of only the managed rule
powershell -File scripts/windows/netplus-firewall-policy.ps1 `
  -Action Rollback -Execute -Port 18020
```

It refuses Apply/Rollback without elevation and `-Execute`, refuses `Any` /
`0.0.0.0/0`, refuses ambiguous duplicate rule names, never edits Windows
Firewall profiles or a Group Policy rule, and never opens a runtime port. The
API only exposes readback/drift, not mutation.

## Evidence rules

- Store raw JSON under `.data/` (gitignored) and a sanitized copy under
  `docs/evidence/` if needed.
- Never record passwords, tokens, device signatures, private keys, file
  contents or firewall rule GUIDs that are not needed.
- Label Defender readback as **status only**, not EDR integration or detection.
