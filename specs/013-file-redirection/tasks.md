# Tasks: File and Device Redirection

**Input:** `specs/013-file-redirection/spec.md`

**Note:** The server-mediated upload/download slice is implemented and tested under `004-application-publishing` (`FILE-001`). It is not drive/device redirection.

## Phase 1: Server-mediated transfer (cross-reference)

- [x] T013-01 [P] Cross-reference the tested file-transfer slice in `docs/FILE_TRANSFER.md`.
- [x] T013-02 [P] Trace upload/download in `docs/FEATURE_MATRIX.json` as `FILE-001` (spec `004-application-publishing`).
- [x] T013-03 [P] Keep `REF-006` as IN_PROGRESS with the "not drive redirection" limitation.
- [ ] T013-04 [P] Move/duplicate the file-transfer specification into this group if the project decides redirection should own it; currently `004` owns the policy-facing slice.

## Phase 2: Drive/device redirection (BLOCKED)

- [ ] T013-05 Drive redirection / virtual drive letters.
- [ ] T013-06 Real Open/Save dialog integration.
- [ ] T013-07 Audio output/microphone redirection.
- [ ] T013-08 Smart card/USB/printer redirection where supported.
- [ ] T013-09 Clipboard image/file payloads (text is implemented).
- [ ] T013-10 Malware/DLP/content scanning and file preview. (2026-12-06: capped text/image preview delivered; malware/DLP/content scanning remains.)
- [x] T013-11 Resumable/parallel transfers and cancellation UI. (2026-12-06: chunked resume with server-confirmed offsets and owner cancellation delivered; parallel chunks are not.)
- [ ] T013-12 Shared spool/HA and per-org storage quota.

## Evidence rule

The checked cross-reference tasks point to real tests/documents. None of the redirection tasks may be checked without real device/driver/OS acceptance.
