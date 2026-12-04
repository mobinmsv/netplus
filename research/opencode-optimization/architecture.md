# Optimized OpenCode architecture

**Date:** 2026-12-05

## Layers

```text
User / Desktop UI
  └─ OpenCode V2.2.5 service (~/.config/opencode)
       ├─ Global AGENTS.md (context + safety rules)
       ├─ Project AGENTS.md (NetPlus mission/security/commands)
       ├─ Project memory (.project-state/MEMORY)
       ├─ Skills (on demand, exact IDs)
       │   ├─ Superpowers: process/workflow skills
       │   ├─ ECC selected: retrieval, standards, TDD, orchestration
       │   ├─ UI/UX Pro Max: design intelligence + local search
       │   ├─ Understand Anything: deep analysis/dashboard
       │   └─ Graphify: code graph usage
       ├─ Agents (global + project)
       │   ├─ ECC: architect, reviewer, build resolver, harness optimizer, TDD guide
       │   ├─ Custom: researcher, implementer, debugger, optimizer
       │   └─ Project: security, release, accessibility, Windows lab, Graphify, Spec Kit
       ├─ Plugins: ponytail, Graphify reminder, Superpowers
       └─ MCP: animorio, browse, rea, vibefarsi
```

## Division of responsibility

| Need | Primary | Secondary / when justified |
|---|---|---|
| “Where is X / what calls Y?” | Graphify query | targeted git grep + small file range |
| Broad architecture understanding | Graphify report + project memory | Understand Anything deep graph/dashboard |
| Design/UI decision | UI/UX Pro Max search | existing design system/VibeFarsi skill |
| Feature workflow | Superpowers brainstorming → writing-plans → TDD | ECC tdd-workflow as checklist |
| Bug | Superpowers systematic-debugging | `debugger` agent, build resolver for compile errors |
| Code review | ECC `ecc-code-reviewer` + project security agent | Superpowers requesting/receiving review |
| Parallel implementation | `team-agent-orchestration` + `dispatching-parallel-agents` | `implementer` agents in isolated worktrees |
| Context pressure | `strategic-compact` (manual adaptation) | project memory and summaries |
| Learning/retrospective | ECC `continuous-learning-v2` (manual) | `MEMORY/DECISIONS.md` |

## Retrieval flow

1. Check project `AGENTS.md` and `.project-state/MEMORY/INDEX.md`.
2. If `graphify-out/graph.json` exists, query it with a focused question and a 1200-token budget.
3. If the graph is insufficient, use `git grep`/`grep` for symbols, then read only the relevant line ranges.
4. Use Understand Anything only when the question is architectural/deep or a visual dashboard is requested.
5. Record durable findings in project memory; do not re-derive them next session.

## Why this is smaller than a full ECC install

A full ECC install would add 328 skills, 72 agents, 99 commands and a hook runtime. Most of it is irrelevant to this repository and would increase discovery noise, permission risk and context injection. The selected set covers the requested workflows while keeping the always-loaded instruction layer at 37 global lines + 9 project lines.

## Boundaries

- No unsupported hooks, fake memory daemon or automatic agent fan-out.
- `continuous-learning-v2` and `strategic-compact` are manual adaptations, not native hook automation.
- Graphify is AST-only for code; it is navigation, not runtime/security proof.
- Understand Anything’s full pipeline is not part of startup and was not run in this optimization session.
