# Architecture gap analysis

| Area | TSplus (documented/observed) | NetPlus | Verdict |
|---|---|---|---|
| Remote desktop transport | RDP-based product; runtime unobserved | WebSocket JPEG/H.264 + guacd 1.6.0 capability path; real target missing | Gap/unknown |
| Windows session model | Session/desktop product; runtime unobserved | single interactive agent; no service/worker/private desktop | Critical gap (F-001/HOST-009) |
| Application publishing | documented app publishing/assignment | server-authorized launch, assignments, policy | Partial, stronger authz model |
| Web access | HTML5 client documented | React portal/PWA, browser frames, H.264/JPEG | Partial |
| Printing/drives | Universal Printer/drive redirection documented | local print-to-PDF, server file transfer/shared folders only | Major gap |
| Identity | AD/Entra/SAML documented | local MFA/passkey/OIDC/LDAP mock; no real IdP | Gap |
| Multi-server/HA | farm/gateway documented | no multi-server HA | Gap |
| Installer/lifecycle | .NET WinForms installer with embedded 7-Zip/update downloader | unsigned EXE/MSI, stale Electron, clean-VM blocked | Gap |
| Administration | mature vendor console | Persian RTL admin, users/groups/apps/hosts/sessions/audit/security | Partial/strong UX |
| Deployment | vendor installer | pnpm/Postgres dev stack; Docker BUILD_ONLY | Gap |

## Key conclusion

The largest architecture gap is the Windows session boundary and real RDP execution, not the UI. TSplus runtime behavior is still unobserved; the installer is .NET WinForms and downloads/updates components, but the installed service and protocol architecture remain unknown.
