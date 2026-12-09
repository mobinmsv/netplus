# Parity decisions

- **D-001:** TSplus baseline blocked by host capacity, not acquisition. No comparison until 16 GB/4-core host and trial acceptance.
- **D-002:** F-001 private desktop first, service/worker second; private desktop is not full isolation.
- **D-003:** H.264 next: continuous-motion trace, then direct-raw path; keep JPEG.
- **D-004:** guacd 1.6.0 required; 1.3.0 rejected. Fingerprint wire format is `sha256:<hex>`.
- **D-005:** TSplus installers are .NET WinForms/IL-only static artifacts; no runtime behavior is inferred from strings. Runtime lab remains required.

Full records: `research/competitive/decisions/`.
