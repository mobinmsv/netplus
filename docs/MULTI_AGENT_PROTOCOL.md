# Multi-agent protocol (NetPlus)

This project uses OpenCode V2 subagents. The full design is in
`research/opencode-optimization/multi-agent-design.md`.

## Before delegating

- Check project `AGENTS.md`, `.project-state/CURRENT_PHASE.md`, `NEXT_ACTION.md` and `.project-state/MEMORY/INDEX.md`.
- Use Graphify/targeted search first; do not send a subagent a whole repository dump.
- Split only independent work. If task B needs task A's output, run A first.

## Contract for every child

State: objective, owned files, forbidden files, constraints, expected evidence and stop conditions. Give only the context the child needs.

## Ownership

- One editor per file set.
- Reviewers/researchers/architects/debuggers are read-only by default.
- Implementers may edit only their assigned scope.
- Large or conflicting changes use a git worktree on `D:`.

## Parallelism

Safe in parallel: research, architecture, independent reviews, independent tests, read-only analysis of separate areas.
Not safe: two agents editing the same file, schema migration + dependent test, or work that depends on an unmerged interface.

## Completion

The parent integrates, runs `pnpm typecheck` and the relevant tests, checks the diff and updates memory/traceability. A child report is not acceptance.
