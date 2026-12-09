# REA capabilities used

- REA MCP connected; portable PE resource inspection and managed-artifact inspection worked.
- `inspect_pe_resources`: complete 6-resource tree on both installers (icon, group icon, version, manifest).
- `inspect_managed_artifact`: confirmed PE32 IL-only x86, CLI runtime 2.5; metadata malformed (`Duplicate metadata stream #GUID`), so assemblies/types could not be enumerated.
- `open_binary`/`binary_overview`: unavailable. Ghidra 12.1 not configured and reports the target as managed; Hopper is macOS-only; IDA/Kuna are not configured. No decompilation was performed.
- No runtime execution, process injection, packet capture, credential access or protected-process inspection.

Evidence IDs: `ev_3aa08e06…` (resources), `ev_e7a38835…` (resources), `ev_d2996aa1…` (managed), `ev_e94b43d4…` (managed).
