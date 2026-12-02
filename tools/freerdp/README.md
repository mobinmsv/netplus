# tools/freerdp — build-only FreeRDP client

Not part of the workspace, not shipped, not signed, not wired into the portal.
It exists to verify the RDP dependency and to exercise the process-isolated
adapter in `apps/api/src/transport/rdp/`.

```powershell
node verify.mjs      # prints version + SHA-256 for each binary
```

Provenance, hashes, the `wfreerdp` situation and licensing notes are in
`VERSION.txt`; the raw version and `-?` output are in `evidence/`.
Analysis and browser-delivery options:
`research/transports/RDP_FREERDP.md`.

Quick manual check (no RDS host here, so it fails at TCP — that is expected):

```powershell
printf 'fake-passphrase\n' | ./sdl-freerdp.exe -v:127.0.0.1:3399 -u:probe -from-stdin -log-level:WARN
```

Never put a real password on the command line. The adapter writes it to stdin.
