# TSplus desktop architecture (what is actually known)

**Status: DOCUMENTED + INFERRED. Runtime behavior is UNKNOWN/BLOCKED.**

The TSplus trial installer was acquired and hash/Authenticode-recorded, but it
was never executed. Ghidra cannot process the managed installer
(`managed_target_unsupported`), and runtime analysis is blocked:
`research/reports/TSPLUS_RUNTIME_BEHAVIOR.md`,
`research/feature-inventory/features.json`.

## Documented model

| Area | Finding | Confidence |
|---|---|---|
| Remote access | TSplus Remote Access publishes Windows sessions/applications over RDP and exposes a web/HTML5 client through a gateway | DOCUMENTED |
| Desktop publishing | Full desktop and published-application modes are documented product features | DOCUMENTED |
| Session ownership | Sessions are Windows/RDS sessions, not a TSplus-invented kernel session | INFERRED (product does not ship a Windows session engine) |
| Graphics pipeline | Exact codec/update flow (RDP graphics, H.264, bitmap caching) not observed | UNKNOWN |
| Process tree / services / modules / network | Not observed | UNKNOWN |
| Multi-user | Depends on the Windows edition and RDS licensing of the host | INFERRED |

## Implication for NetPlus

TSplus is a **gateway/client over Windows sessions**, not a way to create
sessions without Windows. Therefore:

1. NetPlus must use real Windows sessions and the user's real token.
2. "Full desktop" means streaming an actual interactive session, with Explorer,
   taskbar and Start menu coming from Windows.
3. Concurrent per-user desktops require the same infrastructure any RDP product
   needs: Windows Server RDS + CALs, or separate VMs. No private-desktop trick
   replaces that.
4. Do not copy TSplus code or bypass licensing/activation. Only observable
   architecture patterns are used.

## What would raise confidence

- Execute the trial on an isolated, licensed Windows Server lab VM (currently
  blocked: no second VM/RAM, no Server license).
- Observe process tree, services, session IDs, gateway connections and HTML5
  client behavior with allowed tools.
- Compare full-desktop and app-publishing flows end to end.
