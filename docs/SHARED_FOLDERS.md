# Shared folders (فایل‌های اشتراکی)

Persistent, org-scoped file collections stored by the NetPlus control plane.
This is a separate feature from session `file_transfers`: it has no host
directory, no drive letter, and no session membership requirement.

## What it is

- `shared_folders`: name, owner, `visibility` (`org` or `restricted`), quota,
  soft delete.
- `shared_folder_grants`: direct user or group grants with role `read` or
  `write`.
- `shared_files`: metadata only (`name`, `size_bytes`, `sha256`, status,
  uploader, soft delete). Bytes never enter PostgreSQL.

Statuses: `uploading`, `ready`, `rejected`, `failed`.

## Storage

- Blob store: `<SHARED_DIR>/blobs/<sha[0:2]>/<sha256>`.
- Resumable temp file: `<SHARED_DIR>/tmp/<server-generated-file-id>.part`.
- A browser never supplies a filesystem path. The only path inputs are the
  file's display name (validated) and the server-generated row id.
- Content is deduplicated per organization by SHA-256. Quota still counts each
  logical file row, so dedupe cannot be used to exceed a quota.
- Soft delete releases quota immediately. A blob is physically removed by the
  sweeper only when no live row and no still-retained trash row references the
  same SHA. Trash retention defaults to 30 days.

## Authorization (server-side, deny by default)

| Viewer | Org-visible folder | Restricted folder |
| --- | --- | --- |
| Owner | write (and folder delete) | write (and folder delete) |
| Role permission `files.manage` | write (and folder delete) | write (and folder delete) |
| Direct/group `write` grant | write | write |
| Direct/group `read` grant | read | read |
| Any active same-org user | read | 404 |
| Other organization | 404 | 404 |
| Suspended/disabled user | 401 | 401 |

- A write grant wins over a read grant and over org visibility. There is no
  explicit deny grant in this slice.
- Read access never allows upload, chunk append, complete, rename or delete:
  those return `403 SHARED_FOLDER_READ_ONLY`.
- Only the owner or `files.manage` may delete a folder
  (`403 SHARED_FOLDER_DELETE_DENIED` otherwise).
- There is no session ACL and no check that a session exists or is running.

## API

Cookie auth, CSRF double-submit on mutations, and `requirePasswordCurrent` on
mutations. Base path: `/api/v1/portal/shared-folders`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/` | List visible folders with role, usage and limits |
| POST | `/` | Create folder (`name`, `visibility`, optional grants) |
| DELETE | `/:id` | Soft-delete folder and its files (owner/admin) |
| GET | `/:id/files` | List files and folder quota |
| POST | `/:id/files/uploads` | Start or resume (`x-file-name`, `x-file-size`, optional `x-file-overwrite`) |
| PUT | `/:id/files/uploads/:fileId` | Append one chunk at `x-file-offset`; mismatch is `409 FILE_OFFSET_MISMATCH` with `receivedBytes` |
| POST | `/:id/files/uploads/:fileId/complete` | Verify declared size and `x-file-sha256`, scan, dedupe, commit |
| GET | `/:id/files/:fileId/content` | Download; `?preview=1` uses an inert text/image allow-list |
| PATCH | `/:id/files/:fileId` | Rename a ready file |
| DELETE | `/:id/files/:fileId` | Soft-delete a file |

Uploads are chunked and resumable: the server-confirmed `receivedBytes` is the
only resume offset. Completion re-hashes the temp file; a mismatch marks the
row failed and returns `400 FILE_HASH_MISMATCH`.

## Limits and validation

| Setting | Default | Meaning |
| --- | --- | --- |
| `SHARED_DIR` | `.data/shared` | Blob and temp root |
| `SHARED_FILE_MAX_MB` | 64 | Maximum size of one file |
| `SHARED_FOLDER_QUOTA_MB` | 2048 | Quota assigned to a new folder |
| `SHARED_ORG_QUOTA_MB` | 20480 | Aggregate org quota |
| `SHARED_TRASH_RETENTION_DAYS` | 30 | Trash retention before blob GC |

- Quota is checked at start and re-checked under `SELECT ... FOR UPDATE` on the
  folder row at completion. Concurrent starts serialize on that row, so two
  uploads cannot both consume the remaining quota.
- File names reuse `validateTransferFilename`: separators, traversal,
  trailing dots/spaces, control characters, bidi/zero-width controls and
  Windows reserved names are rejected.
- Folder names additionally cap at 80 characters.
- Uploads reject the default dangerous extension deny-list in
  `packages/shared/src/files.ts` (executables, scripts, installer/link types)
  with `403 SHARED_FILE_EXTENSION_DENIED`.
- Every start, upload, download, preview, rename, delete and folder mutation is
  audited in `audit_events` (`shared_*` actions).

## Scanner hook

The existing fail-closed `FILE_TRANSFER_SCAN_COMMAND` hook is invoked on the
completed temp file before commit. A non-zero exit, timeout or missing binary
rejects the upload (`422`) and records `shared_file.rejected`. When no command
is configured the hook is disabled.

## Explicit non-claims

- Not a drive letter, mapped network drive, SMB share, WebDAV endpoint or host
  directory. No agent/host filesystem is involved.
- No built-in antivirus, DLP or content-disposition engine. The optional
  external scanner hook is deployment-provided; the extension deny-list is not
  malware scanning.
- Soft delete is metadata, not secure erase. The blob remains until trash
  retention and GC; storage-level secure erasure is the operator's
  responsibility.
- Grant management is not in the portal UI in this slice. Grants can be set on
  folder creation via the API; changing them later is an administrative
  database/API task.
- No restore-from-trash UI. Trash retention only delays physical GC.
