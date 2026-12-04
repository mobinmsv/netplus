# Multi-agent design

**Date:** 2026-12-05

## Roles

| Role | Agent | Mode | Edit | Use |
|---|---|---|---|---|
| Architect | `ecc-architect` | subagent | no | System design, boundaries, trade-offs |
| Researcher | `researcher` | subagent | no | Official docs/API research, source/version notes |
| Implementer | `implementer` | subagent | yes | Bounded change with tests, one file set |
| Tester | `ecc-tdd-guide` | subagent | yes | Failing test → green → refactor |
| Reviewer | `ecc-code-reviewer` | subagent | no | Independent quality/security review |
| Debugger | `debugger` | subagent | no | Reproduction, hypotheses, root cause, patch scope |
| Optimizer | `optimizer` + `ecc-harness-optimizer` | subagent | no / config | Performance evidence / harness tuning |
| Build repair | `ecc-build-error-resolver` | subagent | yes | Minimal build/type fixes |
| Project specialists | security/release/accessibility/Windows agents | subagent | varies | Repository-specific gates |

## Orchestration rules

1. **Independence first.** Fan out only tasks that do not need each other’s output.
2. **One editor per file set.** Two agents must never edit the same file or generated artifact concurrently.
3. **Read-only parallelism.** Reviewers, researchers, architects and debuggers can run in parallel safely.
4. **Explicit contracts.** Each child gets: objective, owned files, forbidden files, constraints, expected evidence and stop conditions.
5. **Minimal context.** Do not send the whole repository; send the relevant paths and memory links.
6. **Worktrees for conflict.** Use isolated worktrees on `D:` for large or conflicting changes; never create node_modules/worktrees on `C:`.
7. **Integration is a parent job.** A subagent’s “done” is a report, not acceptance. The parent runs typecheck/tests and checks the diff.
8. **No premature fan-out.** Do not spawn agents for a one-file read or a task with a single dependency chain.
9. **No duplicate research.** Store the usable result in memory/docs and point later agents to it.
10. **Verification before completion.** Run the narrowest sufficient tests and report failures; no success claim without output.

## Parallel patterns

- Research + architecture (read-only) in parallel, then one implementation plan.
- Implementation in one worktree + independent review of the resulting diff.
- Test authoring and production-code review can run in parallel only when they do not touch the same files.
- Never parallelize a migration change with a test that depends on the final schema.

## Current constraint

OpenCode V2 subagents run in the background and return reports. The parent must explicitly integrate and verify. The `browser` tool detachment is unrelated to agent concurrency; the `browse` MCP remains available.
