# Code graph (Graphify)

Graphify is installed (`graphifyy v0.9.124`) and was used to build a local code graph for faster navigation.

## Current graph

- Command: `graphify extract . --code-only --out .` (AST only; docs/images skipped, no LLM/API key needed), then `graphify update .` / `graphify cluster-only . --no-viz --no-label`.
- Result (2026-12-02, HEAD `af5f9e3` + dirty working tree): **1,594 nodes / 4,197 edges**, 93 communities, 98% EXTRACTED / 2% INFERRED.
- Report: `graphify-out/GRAPH_REPORT.md`.
- Security audit: `docs/CODE_GRAPH_AUDIT.md` (launch authorization, browser session tokens, host-agent trust boundary, duplication/coupling, cycles/dead ends).
- Query:
```powershell
graphify query "Where is application launch authorization enforced and how does the host agent verify it?" --budget 2200
graphify god-nodes --top 12
graphify explain "launchApplication"
graphify explain "requireApplicationLaunchAccess"
graphify affected "evaluateApplicationAccess"
```

## High-connectivity nodes observed

`cn()`, `Button()`, `useI18n()`, `ApplicationEditorPage()`, `Badge()`, `useAuth()`, `useToast()`, `PageHeader()`, `Input()`, `LoadingPanel()`, `StatusBadge()`, `useApi()`.

These reflect the UI composition density; for security work start at `evaluateApplicationAccess()` → `requireApplicationLaunchAccess()` → `launchApplication()` → host `HostAgent.launchSession()`.

## Notes

- The graph is a local development aid, not a runtime dependency. `graphify-out/` is gitignored because it is large and machine-specific.
- Rebuild after major refactors:
```powershell
graphify update .
graphify cluster-only . --no-viz --no-label
# only if the rebuild is intentionally smaller after deletion/dedup:
graphify extract . --code-only --out . --allow-dedup-shrink
graphify cluster-only . --no-viz --no-label
```
- Graphify backs up the previous snapshot under `graphify-out/<date>/` before replacing it. Review a shrink before forcing; exact-dedup shrinks are usually safe but are not automatically proof that no source was lost.
- SQL migrations are **not** in the graph unless `tree_sitter_sql` is installed; read `apps/api/migrations/*.sql` for schema/constraint claims.
- `graph.json` is undirected (`directed: false`). Use `graphify path ... --undirected` for implicit protocol contracts; a directed “no path” result does not mean the runtime paths are unrelated.
- A full graph including docs/specs requires semantic extraction; it was intentionally skipped here to avoid sending repository documentation to an LLM provider. Use `--code-only` for free, local AST navigation.
- Graph edges are extracted/inferred according to Graphify's own confidence rules; verify security-critical conclusions against source and tests. The audit reports static findings separately from runtime evidence.
