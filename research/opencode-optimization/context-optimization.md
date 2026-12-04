# Context optimization

**Date:** 2026-12-05

## Problems in the baseline

- The project `AGENTS.md` was the only persistent instruction; there was no compact memory index.
- Agents could recurse through a 670-file repository or read whole files for a single symbol.
- Skills were not loaded all at once, but the design-skill catalog had no explicit “on demand” rule.
- Graphify existed and was useful but not stated as the first retrieval step in global instructions.
- No durable separation between architecture, decisions, conventions, issues, progress and pending work.

## Strategy

1. **Graph-first retrieval.** When `graphify-out/graph.json` exists, query it before recursive search. A focused query returns a bounded subgraph instead of thousands of raw lines.
2. **Targeted fallback.** `git grep`/`grep` for exact symbols, then read a narrow line range. Never dump an entire directory or a 1,500-line file for a local question.
3. **Batch independent calls.** Parallel reads/searches are allowed when they do not depend on each other; dependent work stays sequential.
4. **No duplicate exploration.** Durable findings go to `.project-state/MEMORY/` or canonical docs; a later session reads the memory first.
5. **On-demand skills.** The model sees skill IDs/descriptions only; full bodies load when the task matches. Superpowers/ECC/UIUX are not preloaded together.
6. **Strategic compaction.** Use natural phase boundaries; preserve decisions, constraints, bugs and completed work in memory before compacting. OpenCode has no native `/compact` command exposed here, so ECC’s `strategic-compact` is adapted manually.
7. **Small always-loaded layer.** Global rules 37 lines, project addition 9 lines. Canonical detail lives in linked docs, not in the prompt.
8. **Subagent context budgets.** Each child gets only the task, owned files, constraints and expected evidence; no whole-project dump.

## Memory model

| Memory | Question it answers |
|---|---|
| `ARCHITECTURE.md` | What are the modules and the critical request/session path? |
| `DECISIONS.md` | Why is it built this way; what must not be undone? |
| `CONVENTIONS.md` | How should code/UI/security/evidence be produced? |
| `KNOWN_ISSUES.md` | What is broken or unverified right now? |
| `PROGRESS.md` | What is actually finished and what evidence exists? |
| `PENDING.md` | What is the next executable work? |

Memory is append/update-only with dates; canonical detail stays in `docs/` and `.project-state`.

## Measured effect

- Graph query output: **~4.1 KB** scoped subgraph vs **25.7 KB** for the two most relevant full files (`authorization.ts` + `sessions.ts`), an ~84% smaller retrieval footprint for that question.
- Query wall time: 1.76–3.38 s after the update (baseline 2.52–4.23 s), but the graph also grew from 2,341 to 2,951 nodes; do not attribute the whole delta to tooling.
- `git grep` remains the fastest first lookup (0.08–0.10 s warm); it is used for exact symbols, not as a substitute for understanding relationships.

Token accounting at the provider level is not exposed by this harness, so no exact token-saved percentage is claimed. The byte footprint and bounded output are the measurable proxies.
