# Per-session worker security model

Date: 2026-12-10. Design only; no independent-session validation on this host.

## Threat model

| Threat | Control |
|---|---|
| Same-user process opens the pipe | explicit ACL (SYSTEM + session user), HMAC secret, client PID binding (planned), per-connection nonce |
| Compromised worker sends forged frames | mutual HMAC v2, ordered seq, direction binding (planned), size/rate limits |
| Worker claims another session/SID | token-derived identity, `ProcessIdToSessionId`, token SID vs context, foreign handle rejection |
| Browser controls another user's session | broker user id + SID ownership; 404 on foreign attach/logoff/window |
| HWND/token leakage | opaque `windowRef`; no raw HWND/token in responses or logs |
| Token theft from logs/DB | tokens never stored; worker secret in memory; no credentials in DB |
| Service compromise | LocalSystem least functionality; explicit DACLs; no arbitrary executable path from the browser |
| RDP licensing bypass | none; no termsrv patch/RDP Wrapper/CAL bypass |

## Required service privileges

LocalSystem plus `SeTcbPrivilege` (WTSQueryUserToken), `SeAssignPrimaryTokenPrivilege`
and `SeIncreaseQuotaPrivilege` (CreateProcessAsUser), `SeDebugPrivilege` only if
strictly required (avoid), service SID, protected state dir, signed binary.

## Authorization

- Browser → broker: NetPlus session/RBAC/assignment; SID link.
- Broker → service: per-session worker identity match; no PID-only trust.
- Worker → supervisor: HMAC secret + challenge; per-session context.
- Launch: signed short-lived ticket bound to session/app/host/user, replay-checked.

## Non-claims

- App-only capture is not OS isolation.
- A worker process is not a security boundary against the same user.
- Two workers in one Windows session are one desktop.
- This design does not prove multi-user until two real sessions pass.

## 2026-12-11 IPC v3 status (E-032)

Directional HKDF keys, per-connection nonces, transcript proofs and v2 rejection are implemented and Windows-verified in the lab. **Production remains FAIL:** the named-pipe peer PID/SID is not OS-bound (a same-user secret holder can claim a PID), worker hello replay before the real supervisor is possible, and secrets are not zeroized after key derivation. These are required before a SYSTEM-service/enterprise claim.
