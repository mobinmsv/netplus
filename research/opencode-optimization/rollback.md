# Rollback

Every change is reversible. The pre-change snapshot is:

```text
C:\Users\mobinrgb\.config\opencode\backups\pre-optimization-20261205-022444\
C:\Users\mobinrgb\.config\opencode\backups\pre-optimization-20261205-022444.tar.gz
research\opencode-optimization\backups\project-20261205-022444\
```

## 1. Restore global config

```powershell
Copy-Item "$HOME\.config\opencode\backups\pre-optimization-20261205-022444\opencode.jsonc" "$HOME\.config\opencode\opencode.jsonc" -Force
Copy-Item "$HOME\.config\opencode\backups\pre-optimization-20261205-022444\cli.json" "$HOME\.config\opencode\cli.json" -Force
```

Then reload the Desktop app or save the config again. The config watcher reloads plugins automatically.

## 2. Remove the Superpowers plugin only

```powershell
opencode plugin remove "superpowers@git+https://github.com/obra/superpowers.git"
```

or remove the `plugins` array from `opencode.jsonc` if it is the only entry.

## 3. Remove new global skills/agents

The new items are:

- `~/.config/opencode/skills/ui-ux-pro-max`
- 10 ECC skill directories (`iterative-retrieval`, `continuous-learning-v2`, `strategic-compact`, `verification-loop`, `eval-harness`, `tdd-workflow`, `coding-standards`, `backend-patterns`, `frontend-patterns`, `team-agent-orchestration`)
- `~/.config/opencode/agents/ecc-*.md`, `researcher.md`, `implementer.md`, `debugger.md`, `optimizer.md`
- `~/.config/opencode/AGENTS.md`

Move them to the backup folder rather than deleting if unsure. Restore the old catalog-only UI/UX stub from:

```text
~/.config/opencode/backups/pre-optimization-20261205-022444/disabled-skills/ui-ux-pro-max.catalog-only.disabled
```

## 4. Remove Understand Anything

```powershell
powershell -File "$HOME\.understand-anything\repo\install.ps1" -Uninstall opencode
Remove-Item "$HOME\.understand-anything" -Recurse -Force
Remove-Item "$HOME\.understand-anything-plugin" -Force
```

The uninstaller only removes junctions it created; the checkout is kept unless removed explicitly.

## 5. Restore project files

```powershell
git checkout -- AGENTS.md
Remove-Item ".project-state\MEMORY" -Recurse -Force
Remove-Item "docs\MULTI_AGENT_PROTOCOL.md" -Force
Remove-Item "research\opencode-optimization" -Recurse -Force
```

`graphify-out/` is gitignored and can be rebuilt with `graphify update .`; do not delete it unless you intend a full rebuild.

## 6. Verify rollback

```powershell
opencode plugin list
opencode mcp list
opencode service status
```

Expect the original two plugins (`graphify`, `ponytail`) and the original four MCP connections. If the Desktop `browser` tool detaches again after a reload, start a new session or restart the Desktop app (not just the service) to reattach its experimental browser integration. It returned automatically in this run.
