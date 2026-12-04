# OpenCode optimization — baseline audit

**Date:** 2026-12-05  
**Host:** Windows 11 x64, bash shell, project `D:\Desktop\Codes\Projects\netplus`  
**Target:** OpenCode Desktop (`@opencode-aidesktop`), which shares the same `~/.config/opencode` as the `opencode` CLI.

## 1. Runtime and paths

| Item | Baseline |
|---|---|
| OpenCode | `opencode v2.2.5` |
| Desktop app | `C:\Users\mobinrgb\AppData\Local\Programs\@opencode-aidesktop\OpenCode.exe` (running, 6 processes) |
| Config dir | `C:\Users\mobinrgb\.config\opencode` |
| Main config | `opencode.jsonc` (10,702 bytes) + `cli.json` |
| Global skills | `~/.config/opencode/skills` (only `graphify`) and legacy `~/.config/opencode/skill` (13 design skills) |
| Global agents | none |
| Project agents | 10 in `.opencode/agents` (accessibility, bootstrap, docs-consistency, graphify, rea, release, security, speckit, windows-lab, windows-real) |
| Project commands | 10 Spec Kit commands; global `command/` also had 10 |
| Global instructions | no `~/.config/opencode/AGENTS.md`; only project `AGENTS.md` |
| Package tools | Node 22.20.0, pnpm 8.6.11, Git 2.41.0 |
| MCP | `animorio`, `browse`, `rea`, `vibefarsi` — all connected |
| Plugins | `ponytail` 5.3.2 + local `graphify.js` |

The project `AGENTS.md` was already strong on mission, commands, security invariants and definition of done, but it had no compact memory index and no global context-efficiency protocol.

## 2. Existing functionality and overlap

- **Graphify was already installed correctly:** CLI 0.9.124 at `C:\Users\mobinrgb\.local\bin\graphify.exe`, skill `~/.config/opencode/skills/graphify`, local plugin `~/.config/opencode/plugins/graphify.js`, and a code graph in `graphify-out/`. It is the official Graphify implementation (the task’s `Janediaa/graphify` URL is not the upstream used by this environment); replacing a newer working install with a fork would be a regression.
- **UI/UX Pro Max was a catalog-only stub:** `~/.config/opencode/skill/ui-ux-pro-max/SKILL.md` explicitly said the upstream data, search scripts and templates were not bundled. It had no searchable data.
- **No ECC, Superpowers or Understand Anything components** were installed.
- **No global agents** existed; project agents were repository-specific.
- **No memory index** separated architecture, decisions, conventions, issues, progress and pending work.
- **No global context protocol** told agents to prefer the graph over recursive grep or to avoid loading every skill.

## 3. Baseline measurements

Repository: 670 git-tracked files (excluding ignored release/node_modules data). Graph: **2,341 nodes / 6,078 edges**, 2.4 MB, built at commit before the Phase 6 WGC merges.

| Measurement | Run 1 | Run 2 | Run 3 | Output |
|---|---:|---:|---:|---|
| `graphify query "Where is session authorization enforced?" --budget 1200` | 4.229 s | 2.516 s | 2.591 s | 4,098 bytes / 315-node scoped subgraph |
| `git grep -n "requireApplicationLaunchAccess" -- apps/api/src` | 0.793 s (cold) | 0.199 s | 0.211 s | 3 lines |
| Relevant full files if read directly | — | — | — | `authorization.ts` 6,764 B + `sessions.ts` 18,940 B = 25,704 B |

The graph query is slower than grep but returns a bounded 4 KB context packet instead of requiring the 25 KB of files that contain the symbol. This is the baseline for the context-efficiency claim; it is not a claim that Graphify is faster than `grep`.

## 4. Constraints found

- OpenCode V2 skill discovery is `~/.config/opencode/skills`, `~/.agents/skills` and `.opencode/skills`; a `~/.opencode/skills` directory written by the UI/UX CLI is **not** a documented global source and had to be moved.
- Claude Code hooks, `$ARGUMENTS`, slash commands and `tools:`/`model:` agent fields are not native OpenCode V2 behavior. ECC and Understand Anything components need adaptation or must be treated as partial.
- The Desktop app’s experimental `browser` tool/skill detached after the background service reload; the `browse` MCP remains connected. This is recorded in `compatibility.md` and `rollback.md`.
- Full Understand Anything analysis can consume a large number of tokens; it must be on-demand, not part of every session.

## 5. Backup before changes

- Global config snapshot: `C:\Users\mobinrgb\.config\opencode\backups\pre-optimization-20261205-022444` and the matching `.tar.gz` (14 MB).
- Project instructions/agents/commands snapshot: `research/opencode-optimization/backups/project-20261205-022444/`.
- No secret was copied into the repository; the global backup stays under the user profile.
