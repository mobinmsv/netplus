# TSplus security model (static)

- Both installer executables have valid Authenticode signatures (research evidence, `CN=TSplus SAS`).
- Remote Access setup requires administrator and is long-path/DPI aware.
- Security setup contains downloader/update and licence-code UI symbols; no runtime security behavior was observed.
- No claim is made about TLS, certificate validation, authentication, session isolation or EDR behavior.
- The 2FA artifact is a 976-byte HTML 404 page, not a PE; it must not be described as an installer.
