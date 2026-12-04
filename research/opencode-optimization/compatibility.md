# Compatibility matrix

**Date:** 2026-12-05  
**Target:** OpenCode V2.2.5 Desktop + CLI.

| Component | Support | Evidence / caveat |
|---|---|---|
| Graphify skill + plugin | **Native** | Skill path `~/.config/opencode/skills/graphify`; plugin loads; query/update work |
| Superpowers plugin | **Native** | V2 `plugins` spec; server log `loading plugin`; 15 skills received |
| UI/UX Pro Max skill | **Native skill, installer path bug** | CLI wrote `~/.opencode/skills`; moved to documented `~/.config/opencode/skills`; search verified |
| ECC skills (selected) | **Native skill format** | `SKILL.md` with name/description; Claude-only `tools:` removed; discovered |
| ECC agents (selected) | **Adapted** | Claude `tools`/`model` replaced with OpenCode `mode`/`permissions`; availability-tested |
| ECC hooks / auto-approve | **Not installed** | Claude Code hook semantics are not native to OpenCode; would add risk |
| ECC continuous-learning-v2 | **Partial** | Skill installed; hook-based observation is absent; manual use only |
| ECC strategic-compact | **Partial** | Skill installed; `/compact` slash command is not native; manual adaptation |
| Understand Anything skills | **Installed, partial invocation** | Skills linked into `~/.agents/skills`; content uses Claude `$ARGUMENTS`/dashboard assumptions |
| Understand Anything full analysis | **Not run** | Token-heavy multi-agent pipeline; on-demand only; viewer help verified but no graph/dashboard loaded |
| Understand Anything viewer | **Built, CLI verified** | Upstream build script fails on PowerShell (`&&`); dashboard `tsc -b` + `vite build` and viewer copy were run manually; `viewer --help` works; no graph loaded |
| MCP `animorio` | **Connected** | `opencode mcp list` |
| MCP `browse` | **Connected** | Real user browser |
| MCP `rea` | **Connected** | Tool namespace returned after restart |
| MCP `vibefarsi` | **Connected** | — |
| Providers/models | **Preserved** | No provider/key edits; config diff only added `plugins` |
| Desktop experimental `browser` tool/skill | **Transiently detached, restored** | It disappeared during one service reload and returned with the 45-tool namespace and `browser` skill; `browse` MCP also remains |
| Windows git-backed plugin install | **Worked** | Superpowers resolved from git without the npm fallback |

## Known limitations

- OpenCode’s global skill source is `~/.config/opencode/skills`; `~/.opencode/skills` is not documented and was corrected.
- OpenCode does not interpret Claude Code’s `tools:`/`model:` agent fields; they were removed rather than assumed.
- OpenCode V2 has no built-in todo tool; Superpowers maps planning to Markdown.
- Understand Anything’s OpenCode installer only links skills; it does not build the viewer or provide native slash-argument substitution.
- Graphify is AST-only for code; 4 SQL files need optional `tree_sitter_sql` and produced no nodes.
