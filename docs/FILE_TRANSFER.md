# Session file transfer

Status: **implemented vertical slice, tested against the real API and a protocol-level host agent; real Windows filesystem smoke passed; real Explorer paste of a policy-confined multi-file CF_HDROP list passed on this Windows 11 host.** This is a server-mediated session-directory transfer, **not** drive redirection and **not** malware scanning. The file clipboard (CF_HDROP) builds on the same transfer policy. Treat it as pre-release.

## What works

- A portal user who owns a running session can upload a file to an agent-managed per-session directory and request a file from policy-allowed host directories.
- Authorization is re-evaluated at transfer time (assignment, deny, schedule, enabled state). The launch-time policy snapshot and the current policy are intersected; neither can widen the other.
- The control plane enforces `fileTransfer` (`disabled`/`upload`/`download`/`both`), size ceiling, extension allow-list, sanitized basename, session state and host-online state before any bytes move.
- The host agent re-enforces direction, filename, extension, size and path confinement. It never accepts an executable path or an arbitrary write location from the browser.
- Uploads are chunked: the browser creates a transfer, appends 4 MiB slices at the server-confirmed offset and only then verifies the whole file, so an interrupted upload resumes instead of restarting. The agent fetches the verified spool from a one-time HMAC-signed URL and writes it with exclusive create (or an explicit user-consented replace).
- A queued or in-flight transfer can be cancelled by its owner; the spool is deleted and the one-time agent token can no longer claim the row. Completed transfers cannot be cancelled.
- Completed downloads can be previewed in the portal (first 512 KB of text or image files only); everything else is served as an attachment.
- Download bytes are read only from the real paths under `allowedDirectories` plus the agent-managed session directory, size-capped, hashed locally, and POSTed to a one-time callback URL.
- Every request, denial, completion and failure is audited without file content or token material. No fake success path exists: the UI shows the row reported by the API.
- An administrator can open a metadata-only transfer browser for a session (`GET /api/v1/admin/sessions/:id/transfers`): direction, filename, size, status and timestamps, scoped to the session's organization. It never returns the agent remote path, SHA-256, spool URL or token.
- The file clipboard (CF_HDROP) uses the same upload/download path: browser-pasted files are uploaded first and then set as the Windows file list; the remote file list can be read and downloaded without bypassing policy. See the dedicated section below.

## Flow

### Upload (browser → remote session)

1. `POST /api/v1/portal/sessions/:id/files/uploads` with `x-file-name` (percent-encoded UTF-8), `x-file-sha256`, `x-file-size` and optional `x-file-overwrite: 1`. The API validates CSRF, session ownership/status/host, policy, name, extension, declared size, quota and active-transfer count, then creates an `in_progress` row. If an interrupted upload of the same name and hash exists it returns that row and the accepted offset (`200`) instead of a new one.
2. `PUT /api/v1/portal/sessions/:id/files/uploads/:transferId` with `x-file-offset` and a raw `application/octet-stream` slice. The API re-evaluates policy on every chunk and appends only at the exact confirmed offset; a stale offset returns `409 FILE_OFFSET_MISMATCH` with the real `receivedBytes`. The body is streamed into `<FILE_TRANSFER_DIR>/<transferId>.bin` under the byte cap (never buffered in memory). A failed chunk keeps the accepted bytes for the next attempt.
3. `POST /api/v1/portal/sessions/:id/files/uploads/:transferId/complete` hashes the whole spool, rejects an incomplete file (`409 FILE_INCOMPLETE`) or a hash mismatch, moves the row to `pending`, signs a one-time URL and sends `session.file` to the owning host over the authenticated agent WebSocket.
4. The agent `GET`s the relative URL, checks the response size and SHA-256, writes `filename` inside `<fileTransferRoot>/<sessionId>/`, refuses symlinks/directories and refuses overwrite unless the user checked the box.
5. The agent sends `session.file.result`. The API marks the row `completed` (storing the remote path for the owner's history) or `failed`, removes the spool file and audits.

### Download (remote session → browser)

1. `POST /api/v1/portal/sessions/:id/files/download` with `{ "path": "C:\\Allowed\\report.pdf" }`.
2. The API validates ownership, policy, absolute path shape, traversal segments and extension, creates a `pending` transfer with the policy's byte ceiling, signs a one-time callback URL and sends `session.file`.
3. The agent resolves the real path, rejects symlinks and paths outside `allowedDirectories` (plus the per-session directory), checks extension/size, hashes the bytes and `POST`s them to the callback URL.
4. The callback atomically claims the row (`pending` → `in_progress`), verifies size/hash, stores a short-lived spool file, marks `completed` and audits.
5. The browser polls `GET /api/v1/portal/sessions/:id/files`, then downloads from `GET /api/v1/portal/sessions/:id/files/:transferId/content` (owner-only). Completed spool files expire after the retention window.

## File clipboard (CF_HDROP)

Status: **implemented vertical slice, tested at protocol/API level, with host-agent filesystem policy tests and a real Windows CF_HDROP acceptance test.** On 2026-12-04 the agent-confined list (two files) was set on the real Windows clipboard, read back by `Get-Clipboard -Format FileDropList`, and pasted by **Explorer's own folder Paste command** into a destination folder with byte-for-byte content verification. The literal Ctrl+V keystroke could not be injected because this console session had no foreground window (`GetForegroundWindow() == 0`, `AppActivate` refused); Explorer's Paste verb is the same shell operation the shortcut invokes. See `tests/windows/clipboard-explorer.test.ts` and the evidence notes below. Text clipboard remains unchanged.

### Fixes found by the real acceptance run

- **Multi-file paste was broken before this phase.** Windows PowerShell 5.1 returns a JSON array from `ConvertFrom-Json -InputObject` as a single `Object[]` object; wrapping it in `@(...)` produced one newline-joined path and `Clipboard.SetFileDropList` rejected the list. A single file happened to stringify correctly, hiding the bug. The agent now assigns the parsed array directly, and the Windows test asserts two files are actually pasted.
- PowerShell cold start exceeded the previous 4–5 second clipboard timeouts on this host (12+ seconds under load). Text read/write now time out at 15 seconds and file-list read/write at 20 seconds; a hung helper process is killed instead of leaving the session stuck.

### Browser → remote (paste files into the session)

1. The browser uploads each chosen file through the same chunked upload protocol. Filename, extension, size, quota, active-transfer, session and host checks are the same as a normal upload; the browser never sends a host path.
2. After every upload reaches `completed`, the session WebSocket sends `{ "type": "clipboard.files.paste", "transferIds": [...] }` (maximum 20 ids).
3. The control plane re-loads every transfer row and verifies that it belongs to this user, session and host, is an upload, is completed and has an agent-reported absolute `remotePath` whose basename matches the transfer. It re-checks the current `fileTransfer` upload direction and extension policy, then sends `session.clipboard.files` with the derived paths.
4. The host agent re-confines every path to `<fileTransferRoot>/<sessionId>`, rejects symlinks, non-regular files, duplicate paths, extension/size violations and any path outside the session directory. Only then does it set the Windows CF_HDROP file list via `System.Windows.Forms.Clipboard.SetFileDropList` in an STA PowerShell process. The result is a typed `session.clipboard.files.result`; the browser shows success only after that acknowledgment.
5. Ctrl+V in Explorer or a Windows application then pastes the files from the agent-managed session directory. The files are not copied into an arbitrary host directory by this feature.

Required policy: `clipboard` must be `write` or `readwrite`, **and** `fileTransfer` must be `upload` or `both`. Access is re-evaluated at paste time. The browser caps one paste at 10 files to stay near the existing 12-uploads/minute limiter; the protocol accepts at most 20 transfer ids.

### Remote → browser (read the remote file list)

1. The browser sends `{ "type": "clipboard.files.read" }`; the control plane requires `clipboard` `read`/`readwrite` and a live session.
2. The agent reads CF_HDROP with `Get-Clipboard -Format FileDropList`, then keeps only regular, non-symlink files that resolve inside `policy.allowedDirectories` or the session transfer directory and satisfy the download extension policy.
3. The control plane validates the path shape and sends `{ "type": "clipboard.files", "files": [{name,path,sizeBytes}], "canDownload": true|false }`. Downloading a listed file still uses the normal `POST /files/download` flow, which re-checks `fileTransfer` (`download`/`both`), allowed directories, extension and size on both the API and the agent.
4. If `fileTransfer` does not allow download, the list may still be read (clipboard `read` policy) but `canDownload` is false and the UI disables the download action. No bytes bypass the transfer policy.

The API audits `clipboard.files_paste`, `clipboard.files_read` and `clipboard.files_denied` with counts/codes only; paths and file content are not written to audit details. This is not drive redirection, not a virtual drive and not a clipboard format proxy for images/HTML.

## Policy and limits

| Control | Source | Enforcement |
|---|---|---|
| Direction | `policy.fileTransfer` | API and agent |
| Max file size | `min(policy.fileSizeLimitMb, current policy, FILE_TRANSFER_MAX_MB)` | API `content-length` + streaming cap; agent fetch/read cap |
| Extension allow-list | `policy.allowedExtensions` (empty = unrestricted) | API and agent, final extension only |
| Allowed download roots | `policy.allowedDirectories` (empty = none; session directory still available for uploaded files) | Agent real-path containment; API rejects unsafe path shape |
| Per-session quota | `FILE_TRANSFER_SESSION_QUOTA_MB` (default 1024) | API on request and callback |
| Active transfers | 5 pending/in-progress per session | API |
| Request rate | 30 upload starts/min, 600 chunk appends/min, 60 completions/min and 12 downloads/min per IP, plus the global limiter | API |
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

`file.upload_requested`, `file.download_requested`, `file.completed`, `file.failed`, `file.denied`, `file.downloaded`, `file.previewed`, `file.cancelled`, `file.token_rejected`. Details contain session id, direction, filename, size, SHA-256, error code/reason and overwrite flag; **never file content or token material**.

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
| Untrusted file rendered by the portal | Preview serves only a hard-coded set of text (`text/plain`) and image types, capped at 512 KB, with `nosniff`, `content-disposition: inline` and a sandboxing CSP; HTML/SVG/PDF/Office are never rendered | A malicious image could still exploit a browser decoder bug; the preview is a convenience, not a scanner. Text is shown in a `<pre>` (React-escaped), not as HTML |
| Malware / data loss prevention | Optional fail-closed external scanner hook on completed uploads: a deployment-provided executable (`clamdscan`, DLP agent) receives the spool path as one argument, no shell; non-zero/timeout/missing binary rejects the transfer and audits `FILE_SCAN_*`. | **No built-in antivirus, content disarm, DLP or file-type sniffing.** The hook is disabled unless configured, and extension checks are not content checks. Do not treat this as a security boundary without a real scanner and an accepted signature policy. |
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
# Optional fail-closed scan of completed uploads. The spool path is appended as
# one argument (no shell). Leave the command empty to disable.
FILE_TRANSFER_SCAN_COMMAND=
FILE_TRANSFER_SCAN_ARGS=[]
FILE_TRANSFER_SCAN_TIMEOUT_SECONDS=60
```

The scan hook runs after the SHA-256 check and before the transfer is marked ready. A missing binary, a non-zero exit, an infected verdict or a timeout fails the transfer (HTTP 422 with `FILE_SCAN_UNAVAILABLE`, `FILE_SCAN_REJECTED` or `FILE_SCAN_TIMEOUT`) and records an audit event. Scanner stdout/stderr is never returned or logged because it can contain file content. This is an integration point, not a bundled antivirus; an operator must install and update the scanner.

Host agent: files are stored under `NETPLUS_AGENT_FILE_TRANSFER_ROOT` when set, otherwise `<isolation root>/transfers/<sessionId>/`. If the agent has no transfer root configured, every `session.file` request fails closed with `FILE_TRANSFER_ROOT_UNCONFIGURED`.

## Evidence

- `tests/integration/file-transfer.test.ts` — 11 passed: upload/download happy path + audit, admin metadata-only transfer browser (no remote path/token), disabled/one-way policy denial, traversal/extension/size rejection, one-time upload and download token replay, cross-user 404, clipboard paste authorization/result/audit, clipboard paste denial when the clipboard policy is disabled, and remote file-list read with `canDownload`.
- `tests/unit/agent-file-transfer.test.ts` — path confinement, no-overwrite/consent-overwrite, sibling-prefix escape, extension/size, pinned-origin fetch/POST, agent policy gate and missing-URL fail-closed.
- `tests/unit/clipboard-files.test.ts` — CF_HDROP list parsing/normalization, session-directory confinement, symlink rejection, extension/size/count/duplicate rejection, policy-root filtering.
- `tests/unit/clipboard-service.test.ts` — paste transfer binding (user/session/host), direction/status, remote path basename, extension and duplicate-path authorization.
- `tests/unit/agent-control-validation.test.ts` — typed clipboard file messages accepted; empty/oversized/malformed payloads rejected.
- `tests/unit/file-transfer-token.test.ts` — HMAC round-trip, tamper, wrong secret, expiry, malformed claims.
- `tests/unit/file-scan.test.ts` — scan hook: disabled pass, zero exit, non-zero rejection, missing binary fail-closed, timeout fail-closed, and a metacharacter filename passed as one argv entry (no shell).
- `tests/unit/file-transfer-validation.test.ts` — shared filename/path/extension rules.
- `tests/windows/file-transfer.test.ts` — opt-in real Windows NTFS smoke (`NETPLUS_REAL_FILE_TRANSFER=1`), passed on this host.
- `tests/windows/clipboard-explorer.test.ts` — opt-in real Windows CF_HDROP acceptance (`NETPLUS_REAL_CLIPBOARD=1`), 3 passed on this host: native write/read round-trip, remote-list filtering against download roots, and a two-file agent-confined list pasted by Explorer into a real folder with content verification. Transcript and foreground limitation: `docs/evidence/clipboard-explorer-acceptance-2026-12-04.md`.

Run:

```powershell
pnpm exec vitest run tests/integration/file-transfer.test.ts
pnpm exec vitest run tests/unit/file-transfer-validation.test.ts tests/unit/file-transfer-token.test.ts tests/unit/agent-file-transfer.test.ts tests/unit/clipboard-files.test.ts tests/unit/clipboard-service.test.ts tests/unit/agent-control-validation.test.ts
$env:NETPLUS_REAL_FILE_TRANSFER="1"; pnpm exec vitest run --config vitest.windows.config.ts tests/windows/file-transfer.test.ts
$env:NETPLUS_REAL_CLIPBOARD="1"; pnpm exec vitest run --config vitest.windows.config.ts tests/windows/clipboard-explorer.test.ts
```

### Real Explorer acceptance notes (2026-12-04)

The acceptance test created two files under `<temp>/transfer-root/session-acceptance/`, ran the same `resolveClipboardPasteFiles` confinement the agent uses, set CF_HDROP, confirmed the list with the native Windows reader, then invoked Explorer's folder `Paste` verb (`Shell.Application` → `Namespace(destination).Self.Verbs()` → `&Paste`). Both files appeared in the destination with identical UTF-8 content. The host console was active in session 2, but `GetForegroundWindow` returned `0` and `AppActivate` returned `false`, indicating a locked/non-foreground desktop; therefore a literal `SendKeys("^v")` could not be verified. This is a UI-automation limitation of the test environment, not a clipboard-format limitation: Explorer itself performed the paste from the CF_HDROP list.

## Not complete

The scanner hook ships disabled and is not a bundled antivirus or DLP engine. There is no drive redirection, no virtual drive/drive letter, no per-org storage quota, no shared spool for multi-instance control planes, and no real malware-signature acceptance. The admin browser is metadata-only (no file content, path or token). The preview is text/image only and is not a content scanner. The file clipboard does **not** implement image/HTML clipboard formats, does **not** make pasted files appear as a virtual drive, and has **not** been accepted with a literal human/automated Ctrl+V keystroke into a foreground Explorer window in this repository; the real Windows test invokes Explorer's Paste command and verifies the resulting files. Opening a file from a remote application's Open dialog and saving through a Save dialog are still manual paths that use whatever the interactive user can reach (B-05), not a virtual drive.
