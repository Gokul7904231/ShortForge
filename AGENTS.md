<!-- SUPER-BACKLOG:1.10.3 START -->
## Workflow system

This section is managed by super-backlog 1.10.3.

**Roles:** Backlog.md = WHAT — specs, acceptance criteria, status and history,
managed exclusively through the `backlog` CLI. Superpowers = HOW — the
methodology skills that decide how the work is done.

### Pipeline (follow in order)

| # | Phase | Phase label | Gate to pass |
|---|-------|-------------|--------------|
| 1 | Idea | — | User states a need; capture it before doing anything else |
| 2 | Brainstorming | — | Explore intent, requirements and design before any creative work |
| 3 | Design gate | — | Human approves the design document |
| 4 | Spec-to-backlog | `phase/spec` set at creation | Decompose the approved design into reviewed tasks with acceptance criteria |
| 5 | Review gate | `phase/spec` | Human reviews specs and acceptance criteria before any code exists |
| 6 | Plan-before-code | `phase/plan` | A written implementation plan is approved by the human |
| 7 | TDD implementation | `phase/impl` | Failing test first, then code; one task per session/PR |
| 8 | Verification & final summary | `phase/verify` | Run tests/lint/typecheck; verification evidence before success claims |
| 9 | Merge & archive | label removed (`done`) | Merge the branch, then close/archive the task via the backlog CLI |

### Binding rules

1. No task, no code — trivial edits only on explicit user instruction.
2. Plan before code — implementation starts only after an approved written plan.
3. Task status changes always go through the CLI backed by verification evidence, never from memory.
4. Skills take precedence over habit whenever a matching skill exists.
5. Phase transitions only via `sbl phase <id> <phase>`, always at a gate passage — never edit phase labels by hand.
6. Delegate by tier — when you delegate, the subtask goes to the cheapest model that solves it reliably (see "Model tiers and delegation" below).
7. Keep the project summary current — if `backlog/docs/architecture.yml` is missing or `sbl summary --check` reports drift after a merge, say so in the final report; run the architecture-summary skill only when the user asks for it.
8. Human checkpoints are the three gates (3, 5, 6) and nothing else — outside them, do not ask for confirmation, make offers or present menus; decide, act and report at the end. Stop only when you are blocked or verification fails. This overrides any skill that asks for an integration or execution choice.

### Model tiers and delegation

Goal: the best result at the lowest token cost.
Default is to do the work yourself in the session.
Delegate only when it pays off: the subtask is self-contained, can be
briefed completely in a few sentences, and is large enough (many files or
sources, much intermediate output). When you delegate, the subtask goes to
the cheapest model that solves it reliably, regardless of the session model.

Tiers (see the examples below for current model names; otherwise use the
closest available equivalents):

- **Light** — purely mechanical: searching, listing, extracting, reformatting.
- **Standard** — clearly specified routine work: research, summaries,
  routine code, tests, documentation.
- **Strong** — demanding work with clear boundaries: complex implementation,
  debugging, reviews.
- **Top** — analysis, design, architecture, interpreting ambiguous results,
  every decision where a mistake is costly or hard to reverse.

When unsure between two tiers, take the higher one. In this pipeline:
brainstorming, specs, plans and the final whole-branch review are Top;
per-task reviews and debugging are Strong; fully specified plan steps,
tests and docs are Standard; lookups and Backlog.md CLI bookkeeping are Light.

When delegating:

- Brief with goal, required context, limits, done criterion and return
  format. Set the model explicitly on every dispatch; never rely on
  inheriting the session model.
- Returns stay brief: result plus evidence (paths, sources, numbers), no raw
  data or logs.
- Start independent tasks in parallel; never redo delegated work yourself.

Quality: responsibility for the result stays with you. Check returns before
using them, the more carefully the costlier a mistake would be. If a result
falls short, do not retry on the same tier — go one tier up or take over
yourself.

If the harness has no subagents or no per-dispatch model choice, work
directly and without mentioning it.

Examples (current as of this super-backlog release):

- Claude Code: the Agent tool's `model` parameter — light `haiku`, standard
  `sonnet`, strong `opus`, top = the strongest available model (e.g. Fable).
- OpenCode: set the tier's model on the subagent, e.g. the `model` field of
  an agent in `.opencode/agents/`.
- Other harnesses: the equivalent per-subagent model setting.

Project-specific human gates are intentionally out of scope for this block.
Add project-specific human gates below the block.

<!-- SUPER-BACKLOG END -->

---

## Workspace Architecture & Operating Guidelines

### 1. ShortForge (FactoryOS) Overview
- **Control Plane** (`apps/web/`): Next.js 16 orchestrator & API gateway.
- **Execution Plane** (`services/rendering-engine/`): FastAPI render workers.
- **Pipeline Stages** (`services/pipeline/floor01_*` ... `floor06_*` + `guardian/`): Domain slices.
- **Verification Gates**: F06 container check (`RenderArtifactVerifier`) & F07 media audit (`VerificationEngine`).
- Detailed architecture: see [CLAUDE.md](file:///c:/Users/ASUS/OneDrive/Desktop/123/aishorts/CLAUDE.md) and [docs/architecture/current.md](file:///c:/Users/ASUS/OneDrive/Desktop/123/aishorts/docs/architecture/current.md).

### 2. Execution Discipline & Quality Bar
- Follow DeepSeek Superagent Attention & Execution Discipline (minimal human attention overhead, fail-closed verification).
- Follow Ponytail full-mode principles: minimal complete changes, no bloat, cite root causes, verify before claiming completion.
- Respect Operator Safety: never restart production background services, delete CAS storage, or rotate credentials without explicit operator confirmation.

### 3. UI/UX Design Engineering & Progressive Pipeline
- For all UI, styling, and frontend component tasks, activate `design-orchestrator`.
- Enforce the 4-stage pipeline (`1-tokens` -> `2-layout` -> `3-motion` -> `4-audit`), loading ONLY ONE specialized skill per stage to conserve token context.
- Treat `DESIGN.md` and `tokens.css` (OpenDesign format) as the single source of truth.
- Enforce strict anti-slop rules (3-tier surface hierarchy, intentional typography tracking, 4 mandatory states: Loading, Empty, Error, Active/Focus) and execute visual inspection gates on Desktop (1440x900) and Mobile (390x844).

---

### 4. ShortForge Dev_Team & Obsidian Operating Protocol
- **Morning Review First (`/morning-review`):** Before writing code for the day, agents MUST read the latest `knowledge/team/daily-reports/` entry, query `knowledge/team/dashboards/Team-Board.base` / open `knowledge/team/handoffs/`, verify Git reality (`git status --short`, `git branch --show-current`, `git worktree list`), and log a concise entry in `knowledge/team/01-MORNING-BRIEF-LOG.md`.
- **Search `Dev_Team/` First (`/assign-task`):** For every incoming task, search `Dev_Team/INDEX.md` and matching `SKILL.md` frontmatter first, select and state the exact specialist(s) (`process/`, `specialists/`, `verification/`) before editing, and enforce strict `cannot_do` boundaries (implementers NEVER self-verify; QA NEVER authors feature code).
- **Brain-Only AI Rule:** AI models reason, route, and propose plans/diffs; `.git`, `.okf/`, deterministic tests (`okf:authority`, Vitest, Pytest), and independent QA verification own execution truth.
- **Engrave Worked Staff Only (`/eod-standup`):** Every completed work item and EOD summary is engraved concisely (no raw chain-of-thought) in `knowledge/team/daily-reports/YYYY-MM-DD.md` strictly for staff members who actually worked that day (no `IDLE` blocks). Prefer `obsidian` CLI when available; fall back to direct Markdown file I/O inside `knowledge/team/` when absent.



