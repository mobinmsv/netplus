# Feature Specification: File and Device Redirection

**Feature Branch:** `013-file-redirection`  
**Status:** BLOCKED  
**Created:** 2026-12-02

## Summary

Policy-controlled upload/download, clipboard/file payloads, audio, drives, printers, smart cards and USB where supported.

## Functional requirements

- Canonical path authorization and size/extension limits
- Malware scanning integration and transfer audit
- Chunked transfer with integrity and cancellation
- Clipboard text/image/file policy
- Audio/microphone/drive/device redirection

## Security and constraints

- File transfer protocol/service and OS sandbox not implemented (B-12).
- No device redirection; do not expose UI labels as working.

## Acceptance evidence

- none — blocked

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
