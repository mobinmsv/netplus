# Known limitations (explicit, current build)

This is the authoritative non-claim list. If a feature is here, it is not complete even if a schema or control exists.

## Critical / security
1. **No OS-level application isolation.** Restricted tokens, private desktops, AppLocker/WDAC, NTFS ACL enforcement and adversarial shell-escape testing are missing. App-only capture is privacy/presentation only. `B-05`.
2. **No multi-user Windows sessions.** The agent runs in one interactive session. Concurrent independent users require RDS/VM isolation and Microsoft licensing. `B-06`.
3. **No real-host filesystem isolation** or guaranteed safe Open/Save dialog behavior. File transfer/drive redirection is not implemented.
4. **No built-in TLS/certificate manager.** Production must use a reverse proxy and HTTPS/WSS. Cookies are production-`Secure`, but HTTP dev must remain loopback.
5. **Clipboard is text-only** via a PowerShell bridge; image/file clipboard and E2E clipboard tests are pending. Policy is enforced in the control plane and agent.
6. **No penetration test, SBOM or dependency scan is complete.** Treat this build as pre-release.
7. **Single control-plane instance.** Agent/session socket registries are in memory; no Redis/NATS coordination, no gateway HA.
8. **Session recording/shadowing is absent.** There is no hidden monitoring.

## Transport / remote experience
9. **RDP compatibility is absent.** The verified browser transport is authenticated WebSocket JPEG frames, not RDP.
10. **WebRTC is absent.** No native media, ICE/STUN/TURN, adaptive codec, hardware encoder or data-channel input.
11. **Audio output, microphone, multi-monitor, webcam and USB/device redirection are absent.**
12. **File transfer, drive redirection and malware scanning are absent.**
13. **Printing is absent.** No virtual printer/PDF pipeline or application print acceptance.
14. **Touch/mobile is not device-tested.** Pointer events and a text input panel exist; pinch/zoom/IME behavior is not certified.
15. **Session reconnect depends on the agent process surviving.** No live migration across servers; new-session failover only.
16. **Single-instance apps** may fail `no_visible_window` due process reuse. Child-process windows may not be captured in app-only mode.
17. **Frame encoding is software JPEG/WebP.** No hardware capture/encode pipeline; CPU use is high on older hardware.
18. **Quality adaptation is basic** (presets, frame skipping, WS backpressure); no formal congestion-control algorithm.

## Identity / enterprise
19. **No LDAP/AD/Entra/SAML/OIDC/WebAuthn.** Only local portal users + TOTP.
20. **No Windows local account creation/linkage.** Portal identity is separate from the Windows execution identity.
21. **No email delivery** for invites/reset; admin shows temporary passwords once.
22. **No IP/geo/trusted-device policies or EDR/firewall integration.**
23. **Single organization** in practice; multi-tenant UI/onboarding/isolation testing is absent.
24. **Role management UI is limited**; custom role API exists but the full permission matrix editor is not built.
25. **No external IdP session integration or SSO.**

## Product/ops
26. **Electron client/admin is not built.** No scanner/tray/printing/native multi-window client.
27. **No signed installers or Windows service/session worker.** Agent runs via Node/TSX in development.
28. **No signed updates/rollback.** Configuration export exists; DB backup/restore scripts and restore test are pending.
29. **No farm synchronization, gateway redundancy, certificate rotation or live migration.**
30. **No PDF reports, SMTP/webhook alerts, OpenTelemetry export or long-term retention scheduling.**
31. **Reference runtime parity is unverified.** No isolated VM/trial execution; the 37.0% figure is verified/tested tracked-scope coverage, not TSplus parity.
32. **No RDP/TSplus performance baseline.** No performance superiority claim is made.
33. **UI English copy is partial; accessibility/mobile tests are incomplete.** A basic Chrome Playwright portal E2E exists (`tests/e2e/portal.spec.ts`), but no axe/mobile/session E2E.
34. **Maintenance mode** blocks non-super-admin launches, but other operational workflows are not paused.
35. **Host key rotation/re-enrollment** requires manual `--force-enroll`; no automatic rotation.
36. **Rate limiting is per-instance/in-memory** for the login route's plugin and DB-backed lockout; no distributed limiter.
37. **SQL migrations are checksum-protected**, but there is no automated schema drift/upgrade test yet.

## Reference uncertainty
TSplus trial/runtime behavior, exact UI, lockout defaults, printing internals, farm failover, SAML/AD flows and performance are **not verified**. Documentation-based inventory only. Do not infer parity from the reference name or from a matching UI label.
