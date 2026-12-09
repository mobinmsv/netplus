# Environment requirements

## Current host

- Windows 11 build 22000, 7.9 GB RAM (~1 GB free), i5-3360M 2 cores/4 threads.
- WSL Ubuntu 22.04, no sudo, guacd 1.6.0 built user-local at `~/.local/guacd-1.6.0`, live probe on 14822.
- `NP-LAB-BASE` Server 2022 Eval VM Off, 2 vCPU, 1–1.5 GB.
- No RDP target configured; no CALs; no CA certificate; no real IdP.

## Needed for product acceptance

| Requirement | Minimum |
|---|---|
| TSplus benchmark host | 16 GB RAM, 4 physical cores, 40 GB free; trial terms accepted |
| RDP target | disposable Windows Server 2022 Eval VM or licensed host |
| Multi-user RDS | licensed RDS host + CALs |
| Signing | CA-issued Authenticode certificate/HSM |
| Identity | real AD/Entra/SAML test tenant |
| Devices | printer, drive, two displays, microphone/camera |
| Independent review | external pentest/parity reviewer |
