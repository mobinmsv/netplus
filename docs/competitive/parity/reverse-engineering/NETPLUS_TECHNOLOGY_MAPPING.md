# NetPlus technology mapping

| TSplus observed/documented | NetPlus current | Mapping |
|---|---|---|
| .NET WinForms installer + 7-Zip payload | unsigned EXE/MSI + Electron/Node packaging | replace with signed reproducible installer |
| Download/update flow | signed update manifest core, no real apply/rollback | harden and sign |
| RDP remote access | guacd 1.6.0 capability path; real target missing | connect real target |
| Session/desktop model | single interactive agent; AppContainer partial | F-001 service/worker/private desktop |
| App publishing | server-authorized launch/assignments/policy | parity strong point |
| Web client | React portal + WS frames/H.264 | add RDP browser client |
| Printing/drives | local PDF + file transfer/shared folders | implement redirection |
| AD/Entra/SAML | local + mock OIDC/LDAP | real IdP integration |
| HA/farm | none | multi-server routing/failover |
