# Skills index (OpenCode → Freebuff / NetPlus)

Installed: 2026-12-05. Source: the user's OpenCode Desktop skill directories
(`~/.config/opencode/skill/*` and `~/.config/opencode/skills/*`), copied here so any
harness working in this repository (Freebuff Desktop, OpenCode, Claude Code, Codex)
can load them without depending on one tool's discovery path.

> The `opencode/` catalog is a local working copy and is gitignored; re-copy it
> from your harness install if a clone needs it. This index is the tracked guide.

## How to use

Freebuff does **not** scan `SKILL.md` folders automatically. Load a skill on demand:

1. Pick the skill from the table below.
2. `read_files` on `skills/opencode/<name>/SKILL.md` (plus any file under its
   `references/`, `data/`, `scripts/`).
3. Follow it for the current phase only; do not preload the whole set.

Do not preload the catalog (AGENTS.md rule: skills are on demand).

## Excluded / trimmed

- `brag` — only the text parts (`SKILL.md`, `slim.md`, `references/`) were copied.
  Its 17 MB of music/SFX assets stay in the OpenCode install; `/brag` cannot render a
  video from this copy without them. Copy `~/.config/opencode/skill/brag/assets` if
  that skill is needed here.
- `continuous-learning-v2` hooks are OpenCode/Claude hook-runtime specific; use it
  manually (see the adaptation note inside its `SKILL.md`).
- `graphify` runtime data is machine-specific and gitignored (`graphify-out/`).

## Catalog

### Design / UI (12)

| Skill | Use when |
|---|---|
| `frontend-design` | Building or beautifying pages, dashboards, components with strong visual direction |
| `frontend-skill` | Restrained composition playbook for landing pages and app UI |
| `redesign-skill` | Upgrading an existing UI to premium quality without breaking behaviour |
| `design-review` | Visual audit + atomic fixes with before/after evidence |
| `impeccable-design-polish` | Post-build polish, animation, hardening, anti-AI-generic critique |
| `emil-design-eng` | Interaction/motion/component craft philosophy ("invisible details") |
| `design-md` | Writing a `DESIGN.md` single source of truth for tokens and visual rules |
| `brand-guidelines` | Brand colour/typography reference (shape your own; not a copy of Anthropic's brand for NetPlus) |
| `theme-factory` | Applying font/colour themes to docs, slides, reports, HTML |
| `platform-design` | Apple HIG / Material 3 / WCAG 2.2 cross-platform rules |
| `web-design-guidelines` | Reviewing product UI against the Vercel Web Interface Guidelines |
| `ui-ux-pro-max` | Searchable UI/UX intelligence: styles, palettes, font pairings, UX rules, chart types, stack recipes (needs Python 3) |

Note: NetPlus UI must stay on **VibeFarsi** (`packages/ui`, `docs/UI_DESIGN_SYSTEM.md`).
These skills inform craft and review; they must not replace the mandatory design system.

### Engineering process (8)

| Skill | Use when |
|---|---|
| `tdd-workflow` | Failing test first, smallest green change, refactor, coverage gate |
| `verification-loop` | Six-phase verification (build, typecheck, lint, tests+coverage, security grep, diff review) before a merge gate |
| `coding-standards` | Cross-project naming/readability/immutability baseline |
| `backend-patterns` | Node/Fastify API design, data access, query performance |
| `frontend-patterns` | React state, rendering performance, component structure |
| `eval-harness` | Defining capability/regression evals and pass@k reliability for agent work |
| `team-agent-orchestration` | Multi-agent fan-out: work items, ownership, branch/worktree isolation, merge gates |
| `iterative-retrieval` | Subagent lacks context; refine retrieval across passes instead of dumping files |

### Context / navigation (3)

| Skill | Use when |
|---|---|
| `graphify` | Any codebase question when `graphify-out/graph.json` exists — treat as a graph query first |
| `strategic-compact` | Session nearing a context limit at a natural phase boundary |
| `continuous-learning-v2` | Capturing reusable lessons from a session (manual mode here) |

### Distribution (1)

| Skill | Use when |
|---|---|
| `brag` | Turning the project into a short launch video (text parts only in this copy) |

## Provenance and licensing

- ECC-derived skills (`backend-patterns`, `coding-standards`, `continuous-learning-v2`,
  `eval-harness`, `frontend-patterns`, `iterative-retrieval`, `strategic-compact`,
  `tdd-workflow`, `team-agent-orchestration`, `verification-loop`) carry
  `metadata.origin: ECC` (MIT). Keep attribution when redistributing.
- `frontend-design` ships its own `LICENSE.txt`.
- `ui-ux-pro-max` data is bundled locally; no network calls.
- These files are **tooling**, not product code: they must not be bundled into the
  NetPlus installer, API, web build or host-agent package.
