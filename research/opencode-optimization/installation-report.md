# OpenCode optimization — installation report

**Date:** 2026-12-05  
**Environment:** OpenCode Desktop + CLI v2.2.5, Windows 11, bash, config `C:\Users\mobinrgb\.config\opencode`.

## Versions

| Component | Version / commit |
|---|---|
| OpenCode Desktop + CLI | 2.2.5 |
| Graphify | 0.9.124 |
| Superpowers | 22f0b46 |
| UI/UX Pro Max | 2.15.0 (CLI), skill data 3.6 MB |
| ECC | 2.2.3, commit 4adeee6 |
| Understand Anything | checkout 2026-12-05; viewer 2.9.8 |
| pnpm used for Understand build | 10.6.2 (repo-pinned) |

## 1. Configuration changes

Only one global config line was added by the official plugin CLI:

```jsonc
"plugins": [
  "superpowers@git+https://github.com/obra/superpowers.git"
]
```

`opencode.jsonc` still contains all existing providers, `disabled_providers`, model selections, MCP servers (`animorio`, `browse`, `rea`, `vibefarsi`), `shell: "bash"`, and the existing `plugin` entry (`ponytail`). The local `graphify.js` plugin remains.

Backup: `~/.config/opencode/backups/pre-optimization-20261205-022444/` plus `.tar.gz` (14 MB).

## 2. Components

### A. Graphify — already installed, verified and updated

- CLI: `C:\Users\mobinrgb\.local\bin\graphify.exe`, version **0.9.124**.
- Skill: `~/.config/opencode/skills/graphify` (official skill with references).
- Plugin: `~/.config/opencode/plugins/graphify.js` (injects one graph reminder per session before the first shell command).
- Project graph: `graphify-out/` (gitignored), updated incrementally with `graphify update .` after the Phase 6 code merges.
- New graph: **2,951 nodes / 7,536 edges / 142 communities**, commit `9c2dfff615bd3e7811a3caabe0127c5e973ff17b`.
- Verification: `graphify query "Where is session authorization enforced?" --budget 1200` returned a scoped 315-node subgraph (4,144 bytes) in 1.76–3.38 s over three runs.
- Note: the upstream URL supplied in the task (`Janediaa/graphify`) is not the implementation already installed; the installed CLI/skill identify the official `safishamsi/graphify` line. Replacing it with a fork would have been a regression, so it was kept and verified.
- 4 `.sql` files contributed no symbols because the optional `tree_sitter_sql` parser was not installed; this is recorded, not hidden.

### B. Understand Anything — installed, skills verified, full analysis not run

- Official Windows installer downloaded, inspected (289 lines) and run with `opencode`.
- Checkout: `C:\Users\mobinrgb\.understand-anything\repo` (538 files, MIT).
- Skills linked into the documented OpenCode compatibility source `~/.agents/skills/`: `understand`, `understand-chat`, `understand-dashboard`, `understand-diff`, `understand-domain`, `understand-explain`, `understand-figma`, `understand-knowledge`, `understand-onboard`.
- Plugin root junction: `~/.understand-anything-plugin`.
- Viewer: repo version 2.9.8. `pnpm@10.6.2 install --frozen-lockfile` succeeded after using the repo-pinned pnpm. The upstream `viewer` build script fails on Windows PowerShell because the dashboard script uses `&&`; `tsc -b` and `vite build` were run directly, then the dashboard output and `core/dist/staleness.js` were copied into `viewer/dist` and `viewer/bin/dist`. `node viewer/bin/viewer.mjs --help` now works.
- **Not run:** initial `/understand` analysis of the whole repository was deliberately not triggered because it is a multi-agent, token-heavy operation. The viewer binary is built and its CLI help is verified, but no knowledge-graph dashboard was loaded. This is an honest partial verification, not a claim that the analysis pipeline was exercised.

### C. ECC — selected components only

- Source: `affaan-m/ECC`, MIT, clone at `.data/opencode-opt/vendor/ECC` (4,951 files, ignored by git).
- **10 skills installed** to `~/.config/opencode/skills/`:
  `iterative-retrieval`, `continuous-learning-v2`, `strategic-compact`, `verification-loop`, `eval-harness`, `tdd-workflow`, `coding-standards`, `backend-patterns`, `frontend-patterns`, `team-agent-orchestration`.
- **5 adapted agents** installed to `~/.config/opencode/agents/`:
  `ecc-architect`, `ecc-tdd-guide`, `ecc-code-reviewer`, `ecc-build-error-resolver`, `ecc-harness-optimizer`.
- Claude-only `tools:`, `model:` and `argument-hint:` fields were removed; agents use `mode: subagent` and OpenCode `permissions`.
- ECC hooks/auto-approve were **not** installed. `continuous-learning-v2` and `strategic-compact` carry an in-file OpenCode adaptation note because their hook/slash-command assumptions do not hold here.
- Full 328-skill/72-agent/99-command install was intentionally avoided. All selected components are on-demand.

### D. Superpowers — official OpenCode plugin installed

- Installed with the official CLI: `opencode plugin add "superpowers@git+https://github.com/obra/superpowers.git"`.
- Resolved version: `22f0b46`.
- Plugin entrypoint from the server log: `~/.cache/opencode/npm/git-superpowers-.../node_modules/superpowers/.opencode/plugins/superpowers.js`.
- The server log shows repeated successful `loading plugin` entries for the Desktop service.
- The session received 15 process skills, including brainstorming, writing-plans, executing-plans, subagent-driven-development, systematic-debugging, TDD, requesting/receiving review, verification-before-completion, git worktrees and skill authoring.
- No manual symlink installation was added; the old symlink instructions were not used.

### E. UI/UX Pro Max — full skill installed and search verified

- CLI `ui-ux-pro-max-cli@2.15.0` installed via `npx` with `init --ai opencode --global`.
- The CLI wrote to the undocumented `~/.opencode/skills/ui-ux-pro-max`; it was moved to the documented global path `~/.config/opencode/skills/ui-ux-pro-max` (3.6 MB, data + scripts + templates).
- The old catalog-only stub `~/.config/opencode/skill/ui-ux-pro-max` was moved to the backup, not deleted.
- `python scripts/search.py "dashboard" --domain style -n 2` returned real `data-dense-dashboard` and `bento-box-grid` rows. Search is functional; Python 3 is present.
- Stack coverage includes Vue, Nuxt, Tailwind, HTML, React and accessibility/RTL guidance.

## 3. Context and memory

- Global instructions: `~/.config/opencode/AGENTS.md` (37 lines), focused on graph-first retrieval, targeted reads, on-demand skills, subagent ownership, backups/secrets and verification.
- Project instructions: added a 9-line “Agent environment and context protocol” section to `AGENTS.md`.
- Persistent memory: `.project-state/MEMORY/` with `INDEX.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `CONVENTIONS.md`, `KNOWN_ISSUES.md`, `PROGRESS.md`, `PENDING.md`.
- No hidden hook was invented; OpenCode’s native `AGENTS.md`/`skills` discovery is used.

## 4. Multi-agent

- 9 global agents available: 5 ECC-derived and 4 custom (`researcher`, `implementer`, `debugger`, `optimizer`).
- Existing 10 project agents preserved; no existing agent was overwritten.
- Availability checks: `ecc-code-reviewer` returned `READY ecc-code-reviewer`; `researcher` returned `READY researcher` after its frontmatter was corrected.
- Protocol: `docs/MULTI_AGENT_PROTOCOL.md`; design: `research/opencode-optimization/multi-agent-design.md`.

## 5. Preserved integrations

- 4 MCP servers are still connected after the restart.
- All providers/models remain in the config.
- `ponytail`, `graphify` and the new `superpowers` plugin load together.
- The experimental Desktop `browser` tool/skill briefly detached during a background service reload, then returned. It is available again; the separate `browse` MCP also remains connected.

## 6. Status summary

| Component | Status |
|---|---|
| Graphify | **Installed + verified + graph updated** |
| Superpowers | **Installed + plugin load verified + skills discoverable** |
| UI/UX Pro Max | **Installed + search verified** |
| Understand Anything | **Installed + skills discoverable; full analysis not run** |
| ECC selected skills/agents | **Installed + adapted; agents availability-tested** |
| ECC hooks / continuous learning automation | **Not installed / partial** |
| Desktop `browser` tool | **Restored after service reload; available** |
| MCP/providers | **Preserved** |
