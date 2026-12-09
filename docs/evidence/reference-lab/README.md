# Reference lab evidence template

Copy this file to `docs/evidence/reference-lab/<yyyy-mm-dd>-<product>.json`
and fill every field from the actual run. A field you cannot observe stays
`null` with a `notes` line saying why.

```json
{
  "schemaVersion": 1,
  "measuredAt": "2026-12-09T00:00:00Z",
  "operator": "",
  "product": "TSplus Remote Access",
  "productVersion": "",
  "installerPath": "",
  "installerSha256": "",
  "licenceType": "trial/evaluation",
  "host": {
    "machine": "NP-LAB-BASE",
    "hypervisor": "Hyper-V",
    "os": "Windows Server 2022 Evaluation",
    "osBuild": "",
    "ramGb": null,
    "vcpu": null,
    "networkMode": "host-only/NAT",
    "display": "1920x1080"
  },
  "scenario": {
    "name": "app-session",
    "application": "Character Map",
    "browser": "Chrome <version>",
    "transport": "RDP/WebSocket/WebRTC",
    "samplesFile": "docs/evidence/reference-lab/<file>.json",
    "samplesSha256": ""
  },
  "result": {
    "p50Ms": null,
    "p95Ms": null,
    "bandwidthKbps": null,
    "fps": null,
    "sessionSetupMs": null
  },
  "deviations": [],
  "notes": ""
}
```

## Checks before citing a result

- `installerSha256` matches the file actually installed.
- `samplesSha256` matches the raw sample file committed with the report.
- The NetPlus run used the same host, display, app and browser.
- Three runs per product, alternating order.
- The report contains no superiority claim beyond what the numbers support.
