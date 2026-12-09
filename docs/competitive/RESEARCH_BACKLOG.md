# Competitive research backlog

Ranked by competitive impact × feasibility. This is not a promise list; each item needs an experiment and evidence.

## Top 20 weaknesses

| Rank | Weakness | Evidence | Impact | Feasibility | Dependency |
|---:|---|---|---|---|---|
| 1 | No real RDP production path | TR-003 IN_PROGRESS; fake-guacd only | Very high | Medium | guacd + RDP target |
| 2 | No printer redirection | REF-005 BLOCKED; local PDF slice only | High | High | driver/PDF path + print tests |
| 3 | No drive redirection | REF-007 IN_PROGRESS; file transfer only | High | Medium | client-side FS bridge |
| 4 | No real AD/Entra/SAML | AUTH-009/REF-011 mock/fake only | High | Medium | test tenant/domain |
| 5 | No RDS/CAL multi-user scale | ENF-009/REF-016 BLOCKED | High | Low (external) | licensed host |
| 6 | Unsigned/stale installers | HOST-010/REF-018; clean-VM blocked | High | Low (external) | CA cert/HSM |
| 7 | No private desktop/session worker | F-001 open; AppContainer partial | Very high | Low | Windows service + desktop |
| 8 | No HA/farm | OPS-006/REF-009/SES-010 | High | Medium | second instance/lab |
| 9 | Physical multi-monitor untested | TR-008/COMP; one display | Medium | Low (hardware) | second display |
| 10 | No independent pentest | Security findings | High | Low (external) | vendor |
| 11 | No TSplus runtime baseline | REF-004 BLOCKED | Very high for claims | Low (RAM/VM) | second VM |
| 12 | Win32/Office/Server compatibility unknown | COMP-003/COMP-004 | High | Medium | apps/lab |
| 13 | App-level audio/mic/webcam missing | TR-005/TR-007; host preview only | Medium | Medium | virtual devices |
| 14 | WAN TURN/WebRTC not tested | TR-005; coturn creds only | Medium | Low (network) | TURN server |
| 15 | File-transfer hardening incomplete | REF-006 | Medium | High | code + tests |
| 16 | Advanced Security parity incomplete | REF-014 BLOCKED | Medium | Medium | geo/EDR/firewall |
| 17 | Mobile/QR physical acceptance | REF-013 simulated | Low | Low (device) | phone |
| 18 | Electron parity incomplete | REF-017 | Low | Medium | packaging |
| 19 | Physical screen-reader acceptance | UI-011 | Low | Low (hardware) | reviewer |
| 20 | Tenant isolation scope incomplete | AUTH-012 IN_PROGRESS | Medium | High | code + tests |

## Top 10 experiments

| ID | Hypothesis | Expected result | Cost | State |
|---|---|---|---|---|
| E-001 | Real guacd advertises the RDP parameters the gateway needs | 1.3.0 lacks cert-fingerprints; rejected | S | REJECTED |
| E-011 | Fail fast when guacd lacks certificate pinning | clear `rdp_guacd_capability_missing` | S | VERIFIED |
| E-002 | H.264 P50 latency is dominated by one pipeline stage | encoder first unit 695→165 ms; 1280×800 no-output fixed | M | VERIFIED (encoder) |
| E-003 | Content-aware JPEG quality reduces bandwidth ≥25% at equal quality | lower bytes, no visible regression | M | NOT_STARTED |
| E-004 | Private desktop for AppContainer closes the desktop gap and keeps capture | F-001 desktop boundary verified | L | NOT_STARTED |
| E-005 | Adaptive frame dropping under backpressure lowers P95 | P95 improves under load | M | NOT_STARTED |
| E-006 | Connection/session setup has removable waits | setup time reduced ≥20% | M | NOT_STARTED |
| E-007 | File-transfer chunking/parallelism raises throughput | ≥1.5× on LAN | S | NOT_STARTED |
| E-008 | API/agent memory pooling reduces RSS under sessions | ≥10% RSS reduction | M | NOT_STARTED |
| E-009 | Dirty-rectangle/ROI encoding lowers static-screen bytes | ≥30% bytes on static UI | L | NOT_STARTED |
| E-010 | A TSplus-ready harness produces comparable numbers | baseline report | M | BLOCKED (VM) |

## Decision log

- E-001 is first because guacd is installed in WSL and requires no purchase; it converts a fake integration into a real protocol contract.
- E-002 is second because H.264 latency is the largest measured performance weakness and can be profiled locally.
- E-004 is deferred until E-002 because capture-on-private-desktop affects the same pipeline.
