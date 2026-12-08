# Print to PDF (local render)

**Status:** lab-verified vertical slice. This is **not** universal/virtual
printer redirection and does **not** capture an arbitrary application's print
dialog.

## What works

1. The owner clicks **Print view to PDF** in the session toolbar.
2. The browser sends the current session canvas as a JPEG to
   `POST /api/v1/portal/sessions/:id/print`.
3. The API checks the application `printing` policy, creates a `print_jobs` row
   and a normal one-time `file_transfers` download row, then sends
   `session.print` with the image and delivery token to the agent.
4. The agent runs `NetPlusPrintToPdf.exe` (in-box C#), which composes an image
   document and prints it through the real Windows spooler to
   **Microsoft Print to PDF** using `PrinterSettings.PrintToFile`.
5. The agent posts the resulting PDF to the one-time transfer URL. The browser
   polls the print job and opens the content route, which serves
   `application/pdf` inline.

## Real evidence (2026-12-07)

`docs/evidence/phase5-media-2026-12-07/result.json` records a real disposable
API + real Windows agent + real session:

- print request completed; PDF **6,238 bytes** (re-run 2026-12-09: **6,738 bytes**);
- magic `%PDF-`;
- `pdfinfo`: Title `NetPlus smoke print`, Producer
  `Microsoft: Print To PDF`;
- the same run also passed webcam frames, audio loopback, screen frames, input
  and process-tree cleanup.

The helper's own tests produced a 175 KB Persian-text PDF and a 225 KB probe PDF,
plus a page-cap test (`--max-pages 1` with 120 lines exits 3 and leaves no PDF).
Those are helper-level tests, not app-print capture.

## Security / policy

- `printing: false` is the default and is enforced by the API before a job row is
  created; the agent rechecks the launch policy.
- Image size/type is bounded (JPEG/PNG, ≤3 MB decoded); title is bounded; page
  cap 40; one job at a time is not enforced but the transfer quota applies.
- The PDF travels through the existing one-time, host-bound transfer token; the
  content route serves it inline with `nosniff`.
- Audit: `print.requested`, `print.delivered` (policy denials use the standard
  API error/audit paths). No image bytes are logged.

## Build

```powershell
node scripts/build-print-helper.mjs
```

## Limits / blockers

- **Only the current session view is printed**, not a document from the remote
  application and not its print dialog. Arbitrary app print capture needs a
  signed virtual printer/port monitor/driver (E2) and real print-dialog tests.
- No virtual printer, printer queue, print preview, cancel, page range, copies,
  duplex, printer discovery, Persian document layout (the screenshot is raster)
  or RDP/Guacamole printing. Ghostscript is not used. The API lists up to 20
  recent jobs with status/size, but a sent job cannot be cancelled.
- The helper is unsigned and built at pack time; Microsoft Print to PDF must be
  installed (it is optional on some Server images). Missing printer fails with a
  bounded error.
- No signed driver, no Session-0 service capture, no WAN/queue/HA.

## Non-claims

Do not call this “remote printing”, “universal printer”, “virtual printer”,
“RDP printing” or “print from any app”. It is a local PDF render of the session
view.
