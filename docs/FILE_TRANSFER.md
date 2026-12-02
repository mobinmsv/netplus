# Session file transfer

Status: **implemented vertical slice, tested against the real API and a protocol-level host agent; real Windows filesystem smoke passed.** This is a server-mediated session-directory transfer, **not** drive redirection and **not** malware scanning. Treat it as pre-release.

## What works

- A portal user who owns a running session can upload a file to an agent-managed per-session directory and request a file from policy-allowed host directories.
- Authorization is re-evaluated at transfer time (assignment, deny, schedule, enabled state). The launch-time policy snapshot and the current policy are intersected; neither can widen the other.
- The control plane enforces `fileTransfer` (`disabled`/`upload`/`download`/`both`), size ceiling, extension allow-list, sanitized basename, session state and host-online state before any bytes move.
- The host agent re-enforces direction, filename, extension, size and path confinement. It never accepts an executable path or an arbitrary write location from the browser.
- Upload bytes are fetched by the agent from a one-time HMAC-signed URL, SHA-256 verified, then written with exclusive create (or an explicit user-consented replace).
- Download bytes are read only from the real paths under `allowedDirectories` plus the agent-managed session directory, size-capped, hashed locally, and POSTed to a one-time callback URL.
- Every request, denial, completion and failure is audited without file content or token material. No fake success path exists: the UI shows the row reported by the API.

## Flow

### Upload (browser → remote session)

1. `POST /api/v1/portal/sessions/:id/files/upload` with raw `application/octet-stream`, `x-file-name` (percent-encoded UTF-8), `x-file-sha256` and optional `x-file-overwrite: 1`.
2. The API validates CSRF, session ownership/status/host, policy, name, extension, `content-length`, quota and active-transfer count. It streams the body into `<FILE_TRANSFER_DIR>/<transferId>.bin` while hashing and enforcing the byte cap (the request is not buffered in memory).
3. A `file_transfers` row moves from `in_progress` to `pending`; the API signs a one-time URL and sends `session.file` to the owning host over the authenticated agent WebSocket.
4. The agent `GET`s the relative URL, checks the response size and SHA-256, writes `filename` inside `<fileTransferRoot>/<sessionId>/`, refuses symlinks/directories and refuses overwrite unless the user checked the box.
5. The agent sends `session.file.result`. The API marks the row `completed` (storing the remote path for the owner's history) or `failed`, removes the spool file and audits.

### Download (remote session → browser)

1. `POST /api/v1/portal/sessions/:id/files/download` with `{ "path": "C:\\Allowed\\report.pdf" }`.
2. The API validates ownership, policy, absolute path shape, traversal segments and extension, creates a `pending` transfer with the policy's byte ceiling, signs a one-time callback URL and sends `session.file`.
3. The agent resolves the real path, rejects symlinks and paths outside `allowedDirectories` (plus the per-session directory), checks extension/size, hashes the bytes and `POST`s them to the callback URL.
4. The callback atomically claims the row (`pending` → `in_progress`), verifies size/hash, stores a short-lived spool file, marks `completed` and audits.
5. The browser polls `GET /api/v1/portal/sessions/:id/files`, then downloads from `GET /api/v1/portal/sessions/:id/files/:transferId/content` (owner-only). Completed spool files expire after the retention window.

## Policy and limits

| Control | Source | Enforcement |
|---|---|---|
| Direction | `policy.fileTransfer` | API and agent |
| Max file size | `min(policy.fileSizeLimitMb, current policy, FILE_TRANSFER_MAX_MB)` | API `content-length` + streaming cap; agent fetch/read cap |
| Extension allow-list | `policy.allowedExtensions` (empty = unrestricted) | API and agent, final extension only |
| Allowed download roots | `policy.allowedDirectories` (empty = none; session directory still available for uploaded files) | Agent real-path containment; API rejects unsafe path shape |
| Per-session quota | `FILE_TRANSFER_SESSION_QUOTA_MB` (default 1024) | API on request and callback |
| Active transfers | 5 pending/in-progress per session | API |
| Request rate | 12 uploads/min and 12 downloads/min per IP, plus the global limiter | API |
| Token lifetime | 600 seconds | HMAC `exp`, checked by API and agent |
| Spool retention | `FILE_TRANSFER_RETENTION_MINUTES` (default 60) | Sweeper deletes spool files |
| Stale transfers | 20 minutes pending/in-progress | Sweeper marks `failed` and removes spool |

`FILE_TRANSFER_MAX_MB` is a hard deployment ceiling (default 256). A policy cannot raise a file above it. The request body limit and the raw content-type parser use the same ceiling.

## One-time token design

- Format: `nft1.<base64url JSON claims>.<base64url HMAC-SHA256>`.
- Key: HKDF-SHA256 over `SESSION_SECRET` with the dedicated info label `netplus-file-transfer-hmac-v1`, so it is independent of cookie/session MACs.
- Claims: `v`, `typ:"file"`, transfer id, session id, direction, host id, absolute expiry. No user identity, filename, path or content.
- The agent receives a **relative URL** (`/api/v1/agent/file-transfers/<id>/content?token=...`) and resolves it against its pinned control-plane server. An absolute URL or a `//host` URL is rejected, so a forged `Host` header cannot redirect the token to another origin. Redirects are disabled on the agent fetch.
- One-time use is enforced by the database, not just the signature: the first presentation atomically moves the row out of `pending`. Replays get `409 FILE_TOKEN_USED`. Expired/tampered/mismatched tokens are rejected and audited as `file.token_rejected`.
- Tokens are never written to audit details or agent logs. The API request logger is disabled; operators must still exclude `/api/v1/agent/file-transfers/` query strings from reverse-proxy access logs.

## Audit events

`file.upload_requested`, `file.download_requested`, `file.completed`, `file.failed`, `file.denied`, `file.downloaded`, `file.token_rejected`. Details contain session id, direction, filename, size, SHA-256, error code/reason and overwrite flag; **never file content or token material**.

## Threat model and residual gaps

| Threat | Mitigation | Residual |
|---|---|---|
| User bypasses UI policy | Server-side policy check on every request; agent re-checks direction/size/extension | A compromised control plane can send any `session.file`; the agent still confines paths but trusts policy values from the launch message |
| Path traversal / sibling-prefix escape | Basename validation rejects separators and `..`; agent compares resolved real paths (`realpath`), not string prefixes | A local attacker who can modify the session directory race could attempt a TOCTOU; directory ACLs and symlink rejection limit it |
| Symlink/junction escape | `lstat` rejects symlinked files; parent real path must be inside a root; upload target real parent checked | Windows reparse points created concurrently after the check are a residual local race |
| Arbitrary overwrite | Exclusive create by default; overwrite only with the user's explicit checkbox; never replaces symlinks/directories | The user can deliberately replace a file in the **session** directory, not arbitrary host paths |
| Token replay | DB state transition + HMAC binding + 10-minute expiry | A token captured before first use is usable once by whoever presents it first (TLS is required) |
| Token exfiltration via Host header / SSRF | Relative URL + pinned origin + `redirect: "error"`; absolute/`//` URLs rejected | Reverse proxies must not log query strings; a compromised control plane is out of scope |
| Oversize upload memory/disk DoS | Streaming spool with byte cap, `content-length` pre-check, quota, active count, rate limit | Spool consumes disk until retention; no per-org disk quota |
| Tampered bytes | SHA-256 from browser checked by API; agent re-checks; download callback checked by API | A malicious browser can send a wrong hash (it fails); SHA-256 is integrity, not authenticity |
| Malware / data loss prevention | None | **No antivirus, content disarm, DLP or file-type sniffing.** Extension checks are not content checks. Do not treat this as a security boundary for hostile files. |
| Drive redirection / remote app file dialogs | None | **Not implemented.** Uploads land in an agent-managed per-session folder; the remote app is not given a virtual drive. Open/Save dialogs can still reach whatever the interactive user can reach (B-05). |
| Multi-user filesystem isolation | None | The agent runs as one interactive user; files are protected by the deployment ACLs, not a per-user OS boundary |
| Encryption at rest | Spool files are mode `0600` and short-lived; DB stores metadata only | Spool is not encrypted at rest; use BitLocker/volume encryption if required |
| HA / multi-instance | Single control-plane spool and in-memory agent hub | A multi-instance deployment needs shared spool + broker; not implemented |

## Configuration

```dotenv
FILE_TRANSFER_DIR=.data/file-transfers
FILE_TRANSFER_MAX_MB=256
FILE_TRANSFER_SESSION_QUOTA_MB=1024
FILE_TRANSFER_RETENTION_MINUTES=60
```

Host agent: files are stored under `NETPLUS_AGENT_FILE_TRANSFER_ROOT` when set, otherwise `<isolation root>/transfers/<sessionId>/`. If the agent has no transfer root configured, every `session.file` request fails closed with `FILE_TRANSFER_ROOT_UNCONFIGURED`.

## Evidence

- `tests/integration/file-transfer.test.ts` — 6 passed: upload happy path + audit, download happy path + owner-only content, disabled/one-way policy denial, traversal/extension/size rejection, one-time upload and download token replay, cross-user 404.
- `tests/unit/agent-file-transfer.test.ts` — path confinement, no-overwrite/consent-overwrite, sibling-prefix escape, symlink policy boundary, extension/size, pinned-origin fetch/POST, agent policy gate and missing-URL fail-closed.
- `tests/unit/file-transfer-token.test.ts` — HMAC round-trip, tamper, wrong secret, expiry, malformed claims.
- `tests/unit/file-transfer-validation.test.ts` — shared filename/path/extension rules.
- `tests/windows/file-transfer.test.ts` — opt-in real Windows NTFS smoke (`NETPLUS_REAL_FILE_TRANSFER=1`), passed on this host.

Run:

```powershell
pnpm exec vitest run tests/integration/file-transfer.test.ts
pnpm exec vitest run tests/unit/file-transfer-validation.test.ts tests/unit/file-transfer-token.test.ts tests/unit/agent-file-transfer.test.ts
$env:NETPLUS_REAL_FILE_TRANSFER="1"; pnpm exec vitest run --config vitest.windows.config.ts tests/windows/file-transfer.test.ts
```

## Not complete

No antivirus/content scanning, no drive redirection, no file preview, no resumable/parallel chunk transfer, no cancellation UI, no admin transfer browser, no per-org storage quota, no shared spool for multi-instance control planes, and no physical-device/real-browser E2E of the dialog. The Windows smoke exercises the filesystem primitives, not a real application writing to the session folder.
