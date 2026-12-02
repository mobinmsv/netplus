# Research evidence index

| Evidence | Description | Status |
|---|---|---|
| `reference-products.json` | Official installer names/sizes/versions/SHA-256/AuthentiCode signer for Remote Access 19.50 and Advanced Security 7.5; 2FA download failure | Verified |
| `tsplus-changelog.html` | Official TSplus changelog snapshot (contains v19.50, 2026-09-22 and later entries) | Verified |
| `vibefarsi-components.json` | Official VibeFarsi MCP component fetch provenance (paths, byte counts) | Verified |
| `../reports/TSPLUS_*.md` | Documentation-based analysis and uncertainty/blocker records | Partial |
| `../REA_SETUP_REPORT.md` | REA skill/CLI/MCP/provider verification; MCP client timeout; runtime blocker | Verified toolchain; runtime BLOCKED |
| `../REA_CAPABILITIES.md` | REA capability envelope and host-specific provider availability | Verified toolchain; runtime BLOCKED |
| `../REA_TOOLCHAIN.json` | Machine-readable REA toolchain, provider and reference-artifact status | Verified |
| `../REA_EXECUTION_LOG.md` | Actual read-only command output and exit/status records | Verified |
| `../feature-inventory/features.json` | Machine-readable reference feature inventory | Partial (docs only) |
| `docs/evidence/windows-*.jpg` | Real Windows agent frames and input results captured on this host | Verified |

No runtime screenshots or behavioral recordings of TSplus exist because the isolated VM was unavailable. Do not fabricate them. The REA reports confirm that the MCP client connection currently fails in the NetPlus workspace and that no native analysis engine is installed; they do not contain TSplus behavioral analysis.
