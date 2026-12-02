# Blockers (documentation copy)

The maintained source of truth is `.project-state/BLOCKERS.md`. Summary:

1. **No isolated Windows VM** — blocks TSplus runtime analysis, RDP/printing/OS isolation tests, performance baselines. Hyper-V exists but no VM/ISO; 8 GB RAM.
2. **No OS-level app isolation** — critical; app-only capture is not a security boundary. Requires Windows service/session worker, restricted token, AppLocker/WDAC, ACLs and real adversarial tests.
3. **No RDP compatibility transport** — needs a vetted FreeRDP/Guacamole-class adapter and licensed RDS host.
4. **No WebRTC transport** — needs native media/ICE/TURN stack and network lab.
5. **No remote printing** — needs signed driver/PDF pipeline and real print test.
6. **No file transfer/device redirection** — protocol/service/ACL/malware scanning absent.
7. **No Electron client/admin, signed installer, Windows service** — no packaging/signing environment.
8. **No identity federation** — LDAP/AD/Entra/SAML/OIDC/WebAuthn absent; no IdP lab.
9. **Advanced Security parity absent** — IP/geo/trusted devices/EDR/firewall/signed updates.
10. **TLS external** — reverse proxy required; no built-in cert manager.
11. **Single control-plane instance** — no HA/shared broker/gateway redundancy.
12. **No independent pen-test/SBOM verification** — SBOM generated, but no external audit.

Do not mark these complete by adding UI/schema. Each requires real acceptance evidence.
