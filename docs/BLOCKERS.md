# Blockers (documentation copy)

The maintained source of truth is `.project-state/BLOCKERS.md`. Summary:

1. **No isolated Windows VM** — blocks TSplus runtime analysis, RDP/printing/OS isolation tests, performance baselines. Hyper-V exists but no VM/ISO; 8 GB RAM.
2. **No OS-level app isolation** — critical; app-only capture is not a security boundary. Requires Windows service/session worker, restricted token, AppLocker/WDAC, ACLs and real adversarial tests.
3. **No RDP compatibility transport** — needs a vetted FreeRDP/Guacamole-class adapter and licensed RDS host.
4. **No WebRTC transport** — needs native media/ICE/TURN stack and network lab.
5. **No remote printing** — needs signed driver/PDF pipeline and real print test.
6. **No file transfer/device redirection** — protocol/service/ACL/malware scanning absent.
7. **No full Electron client, signed installers/service** — a sandboxed Electron shell exists and the NSIS/portable EXEs were rebuilt after the dependency upgrade, but they remain unsigned and the final 17:21 release bundle includes the current 20:10 EXEs. Signing, auto-update, full native parity and the host-agent MSI/service are absent.
8. **No identity federation** — LDAP/AD/Entra/SAML/OIDC/WebAuthn absent; no IdP lab.
9. **Advanced Security parity absent** — IP/geo/trusted devices/EDR/firewall/signed updates.
10. **TLS external** — reverse proxy required; no built-in cert manager.
11. **Single control-plane instance** — no HA/shared broker/gateway redundancy.
12. **No maintained dependency CVE programme or independent pen-test** — SBOM (119 production components) and license inventory exist, and `pnpm audit --prod` is clean point-in-time (0/183), but there is no CI CVE gate or external penetration test.

Do not mark these complete by adding UI/schema. Each requires real acceptance evidence.
