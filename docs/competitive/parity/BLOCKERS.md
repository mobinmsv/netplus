# Parity blockers

| ID | Severity | State | Blocker | Minimum to clear |
|---|---|---|---|---|
| B-RDP-TARGET | Critical | BLOCKED_EXTERNAL | No real Windows RDP target | Windows Server 2022 Eval VM/licensed host |
| B-TSPLUS-LAB | Critical | BLOCKED_EXTERNAL | Host cannot produce citable TSplus baseline | 16 GB/4 physical cores; trial acceptance |
| B-RDS-CAL | Critical | BLOCKED_EXTERNAL | No licensed multi-user RDS/CAL | RDS host + CALs |
| B-F001 | Critical | IN_PROGRESS | No private desktop/session worker | S0 spike, service/worker, multi-user tests |
| B-SIGN | High | BLOCKED_EXTERNAL | No CA certificate | Production certificate/HSM |
| B-PENTEST | High | BLOCKED_EXTERNAL | No independent pentest | External assessment |
| B-IDP | High | BLOCKED_EXTERNAL | No real AD/Entra/SAML | Test tenant/domain |
| B-DEVICES | High | BLOCKED_EXTERNAL | No printer/drive/multi-display hardware | Physical devices/drivers |
| B-H264 | Medium | IN_PROGRESS | H.264 slower than JPEG; input→capture stalls | continuous-motion trace; direct-raw path |

Machine-readable: `blockers.json`.
