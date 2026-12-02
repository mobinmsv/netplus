# Code graph (Graphify)

Graphify is installed (`graphifyy v0.9.124`) and was used to build a local code graph for faster navigation.

## Current graph

- Command: `graphify extract . --code-only --out .` (AST only; docs/images skipped, no LLM/API key needed).
- Result: **1,307 nodes / 3,542 edges**, 73 communities.
- Report: `graphify-out/GRAPH_REPORT.md`.
- Query:
```powershell
graphify query "Where is application launch authorization enforced and how does the host agent verify it?" --budget 2200
graphify god-nodes --top 12
graphify explain "launchApplication"
graphify affected "evaluateApplicationAccess"
```

## High-connectivity nodes observed

`cn()`, `Button()`, `useI18n()`, `ApplicationEditorPage()`, `Badge()`, `useAuth()`, `useToast()`, `PageHeader()`, `Input()`, `LoadingPanel()`, `StatusBadge()`, `useApi()`.

These reflect the UI composition density; for security work start at `evaluateApplicationAccess()` → `requireApplicationLaunchAccess()` → `launchApplication()` → host `HostAgent.launchSession()`.

## Notes

- The graph is a local development aid, not a runtime dependency. `graphify-out/` is gitignored because it is large and machine-specific.
- Rebuild after major refactors:
```powershell
graphify update . --force
graphify cluster-only . --no-viz --no-label
```
- A full graph including docs/specs requires semantic extraction; it was intentionally skipped here to avoid sending repository documentation to an LLM provider. Use `--code-only` for free, local AST navigation.
- Graph edges are extracted/inferred according to Graphify's own confidence rules; verify security-critical conclusions against source and tests.
