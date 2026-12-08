# Untracked-file provenance review — 2026-12-08

**Branch:** `main`  
**Scope:** every untracked path before the Phase 0 commit. No product code was
deleted or reverted. No secrets were found by the targeted scan.

| Path | Size | SHA-256 | Decision | Reason |
|---|---:|---|---|---|
| `docs/TRUTH_PASS_2026-12-05.md` | 8 KB | `71fa3fb422825154b774c46ece340c5a51808fe0504db481b8c6ca1c3492ba34` | commit | Project truth/evidence record referenced by the matrix and `AGENTS.md`; no secrets |
| `prompts/MASTER_PARITY_PROMPT.md` | 32 KB | `bcf03fbeea4970a33c7f83b5f6ed474635e75e57aa87399d2b6bde8253ec8d28` | commit | Execution directive referenced by `AGENTS.md`; no secrets |
| `scripts/windows/vm-boot-when-safe.ps1` | 4 KB | `7032c2b1c4c61b4a4511e31961e411a858d76d4dd49ba79ddddaeb2497c9b473` | commit | Lab-only RAM-guarded VM boot helper; no credentials; not run automatically |
| `skills/README.md` | 2 KB | see index | commit | Tracked index for the local vendored skill catalog |
| `skills/opencode/**` | 4.1 MB / 93 files | — | gitignore | Local working copy of third-party skill references; mixed licences, not a product artifact. Re-copy from the harness install if needed |
| `.data/` | — | — | already ignored | Runtime evidence, backups, agent config and local TLS keys |
| `node_modules/`, `dist/` | — | — | already ignored | Build/dependency output |

## Scan performed

```text
git grep -nIE "(BEGIN (RSA|OPENSSH|EC|PGP) PRIVATE KEY|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,})"
grep -RInE ... docs/TRUTH_PASS_2026-12-05.md prompts scripts/windows/vm-boot-when-safe.ps1
```

Result: **no private keys, cloud access keys, GitHub tokens or `sk-` secrets**.
The `.data/` runtime directory contains host keys/config by design and is ignored.

## Notes

- `skills/opencode/` is intentionally **not** redistributed. Its README documents
  the provenance and the on-demand loading rule. Committing the third-party
  catalog without a complete licence inventory would be a legal risk.
- The untracked-lab review does not convert any limitation into a verified
  feature. It only makes the working tree auditable and clean.
