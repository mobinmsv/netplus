# OpenCode optimization — final report

**Date:** 2026-12-05  
**Target:** OpenCode Desktop + CLI v2.2.5, `C:\Users\mobinrgb\.config\opencode`  
**Project:** `D:\Desktop\Codes\Projects\netplus`  
**Backup:** `~/.config/opencode/backups/pre-optimization-20261205-022444/` (14 MB `.tar.gz`)

## Executive summary

The environment now has a small, on-demand engineering stack instead of a full catalog dump:

- **Graphify** remained the primary AST code graph and was updated to the current code.
- **Superpowers** was installed through the official V2 plugin path and is loaded by the Desktop service.
- **UI/UX Pro Max** was upgraded from a catalog-only stub to the full searchable skill.
- **Understand Anything** was installed as an on-demand deep-analysis/dashboard layer; its full analysis was not run.
- **ECC** contributed 10 selected skills and 5 adapted agents; its 328-skill full install and hook runtime were deliberately not installed.
- **Persistent memory** now separates architecture, decisions, conventions, known issues, progress and pending work.
- **Multi-agent** has 9 global agents plus the existing 10 project agents, with explicit ownership and verification rules.

## Status by requirement

### Successfully installed and verified

| Component | Location | Evidence |
|---|---|---|
| Graphify 0.9.124 + skill + plugin | CLI `~/.local/bin/graphify.exe`; `~/.config/opencode/skills/graphify`; `~/.config/opencode/plugins/graphify.js` | `graphify update .` → 2,951 nodes / 7,536 edges; `graphify query` returned a 315-node scoped packet; plugin reminder observed |
| Superpowers plugin | `plugins` entry in `opencode.jsonc`; resolved `22f0b46` | `opencode plugin list`; server log `loading plugin`; 15 process skills received |
| UI/UX Pro Max 2.15.0 | `~/.config/opencode/skills/ui-ux-pro-max` (3.6 MB) | `python scripts/search.py "dashboard" --domain style` returned real rows |
| ECC selected skills | 10 dirs under `~/.config/opencode/skills/` | Skill `iterative-retrieval` loaded with real content |
| ECC adapted agents | 5 `ecc-*.md` under `~/.config/opencode/agents/` | `ecc-code-reviewer` returned `READY`; the other four are installed but were not individually exercised |
| Custom agents | `researcher`, `implementer`, `debugger`, `optimizer` | `researcher` returned `READY`; the other three share the same corrected frontmatter but were not individually exercised |
| Global context rules | `~/.config/opencode/AGENTS.md` (37 lines) | Loaded into this session (system instruction update) |
| Project context protocol | 9-line section in `AGENTS.md` | Loaded into this session |
| Persistent memory | `.project-state/MEMORY/` (7 files) | Files present; indexed by `INDEX.md` |
| MCP/providers preserved | 4 MCP connected; all providers/models intact | `opencode mcp list`; config diff only adds `plugins` |
| Desktop browser tool | 45-tool namespace + `browser` skill | Returned after a transient service-reload detach |

### Installed but not fully verified

| Component | Why partial |
|---|---|
| Understand Anything (9 skills) | Skills are linked into `~/.agents/skills` and discoverable. The full `/understand` multi-agent analysis and dashboard were not run because they are token-heavy and must be on-demand. |
| Understand Anything viewer | Standalone viewer 2.9.8 is built manually (the upstream build script uses `&&`, which fails under Windows PowerShell) and `--help` works. No graph/dashboard was loaded because the full analysis was not run. |
| ECC `verification-loop` | Installed; its text references Claude Code session phases and must be adapted to `pnpm` commands in this project. |
| ECC `team-agent-orchestration` | Installed; it is a workflow skill, not an automatic orchestrator. |

### Partially supported

- **ECC `continuous-learning-v2`**: skill installed, but ECC’s hook-based session observation is not installed. Use it manually; do not assume instincts are captured automatically.
- **ECC `strategic-compact`**: skill installed, but OpenCode V2 does not expose Claude’s `/compact` command here. Use natural phase boundaries and the native session controls; the skill carries an adaptation note.
- **Understand Anything invocation**: its skills use Claude-style `$ARGUMENTS` and plugin-root assumptions. OpenCode discovery works, but invoke them through the skill tool/plain language and expect to supply paths explicitly.
- **UI/UX Pro Max installer**: the CLI wrote to the undocumented `~/.opencode/skills`; it was moved to the documented global path. The skill works, but the upstream installer path is a compatibility bug.

### Incompatible / deliberately not used

- **Claude Code hook runtime**: ECC hooks, auto-approve and Claude event semantics are not native OpenCode V2. Installing them would add risk without a tested adapter.
- **Claude agent frontmatter as-is**: `tools:`, `model: sonnet`, `argument-hint` were removed/converted; blindly copying them would be wrong.
- **Full ECC catalog**: 328 skills, 72 agents and 99 commands would create discovery noise and overlap. Not installed.
- **Understand Anything full graph**: not run in this session (token cost); not claimed as verified.
- **Any paid service or credential**: nothing purchased or required.

## Measured results

| Metric | Baseline | Final |
|---|---:|---:|
| Graph nodes / edges | 2,341 / 6,078 | 2,951 / 7,536 |
| Graph query median (3 runs) | 2.591 s | 1.832 s |
| Graph query output | 4,098 B | 4,144 B |
| `git grep` median (warm) | 0.199 s | 0.077 s |
| Retrieval footprint for the test question | 25,704 B (two files) | 4,144 B (graph packet) |
| Global skills | 1 graph + 13 legacy design stubs | 12 known global skills + 10 Understand compatibility skills |
| Global agents | 0 | 9 |
| Plugins | 2 | 3 |
| MCP | 4 connected | 4 connected |

The graph query was **29% faster** in this sample and the retrieval packet was **84% smaller**, but the graph was rebuilt and grew; this is an observation, not a controlled productivity experiment. Provider token usage is not exposed, so no exact token-saved percentage is claimed. Details: `benchmark.md`.

## Exact changes

Global:

- `~/.config/opencode/opencode.jsonc`: added the `plugins` array with Superpowers.
- `~/.config/opencode/skills/`: full UI/UX Pro Max + 10 ECC skills.
- `~/.config/opencode/agents/`: 5 ECC-derived + 4 custom agents.
- `~/.config/opencode/AGENTS.md`: new 37-line global protocol.
- `~/.agents/skills/`: 9 Understand Anything junctions.
- `~/.understand-anything/repo` and `~/.understand-anything-plugin`: Understand Anything checkout/junction.
- `~/.config/opencode/skill/ui-ux-pro-max` (catalog stub): moved to backup, not deleted.
- `~/.opencode/skills/ui-ux-pro-max`: removed after copying to the documented path.

Project:

- `AGENTS.md`: 9-line environment/context section.
- `.project-state/MEMORY/`: architecture, decisions, conventions, known issues, progress, pending, index.
- `docs/MULTI_AGENT_PROTOCOL.md`.
- `research/opencode-optimization/`: this report set.
- `graphify-out/`: updated code graph (gitignored).

## Recommendations

1. Keep Graphify as the default code-retrieval layer and run `graphify update .` after large merges.
2. Use Superpowers for the process (brainstorm → plan → TDD → review → verify), ECC `ecc-code-reviewer` for independent review, and UI/UX Pro Max only for interface work.
3. Do not enable ECC hooks until they are tested against OpenCode V2; keep continuous learning manual.
4. Treat Understand Anything as an on-demand architecture/dashboard tool, not a startup step.
5. Add provider-side token/latency telemetry before claiming token savings.
6. Keep the pre-optimization backup until the environment has been used for several real tasks; then remove it deliberately.
7. The standalone viewer is built; generate a real `.ua` graph only when the dashboard is actually needed.

## Rollback

One command path is documented in `rollback.md`; the pre-change snapshot is intact.
