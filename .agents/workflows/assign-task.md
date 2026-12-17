---
description: Search Dev_Team/ first, assign exact specialist(s), enforce strict Dev->QA chain of custody, and engrave worked staff only.
---

# `/assign-task` — Search `Dev_Team/` -> Assign -> Execute -> Engrave

> **Obsidian CLI vs. File I/O:** Prefer `obsidian` CLI if `obsidian version` succeeds; otherwise use direct Markdown file I/O inside `knowledge/team/`.

## Execution Steps

1. **Mandatory Search-Before-Assign (`Dev_Team/`):**
   - Read `Dev_Team/INDEX.md` and relevant `SKILL.md` frontmatter under `Dev_Team/{process,specialists,verification}/`.
   - Select the exact `staff_id`(s) for Design/Architecture (if needed), Implementation (`bmad-dev` / `spec-*`), and Independent Verification (`verif-*`).
   - State the chosen `staff_id`(s) and rationale before any edits begin.
2. **Isolate & Execute:**
   - Use an isolated Git worktree (`branch` mode) whenever concurrent code-modifying staff are active.
   - Follow Brain-Only AI + TDD: write failing test first, implement minimal fix, run deterministic checks (`npm --prefix apps/web run typecheck`, `npm --prefix apps/web run okf:authority`, targeted `vitest`/`pytest`).
3. **Strict Chain of Custody (Zero Self-Verification):**
   - **Dev Handoff:** Implementer writes `knowledge/team/handoffs/HANDOFF-<TASK-ID>-DEV.md` using `TPL-Handoff-Receipt.md` (`handoff_stage: DEV`, `handoff_status: pending`) with exact file paths, commit SHA (or uncommitted diff summary), and deterministic test output. Developers **NEVER** mark their own work `VERIFIED`.
   - **Independent QA/Security Audit:** Separate `Dev_Team/verification/` staff (`verif-bmad-review` / `verif-code-review` / `verif-qa-e2e` / `verif-security`) audits the diff and test output independently and writes `knowledge/team/handoffs/HANDOFF-<TASK-ID>-QA.md` (`handoff_stage: QA`, `handoff_status: VERIFIED` or `REJECTED`).
4. **Engrave Worked Staff Only:**
   - Append a concise `TPL-Work-Engraving.md` summary for **each `staff_id` that actually worked on this task** into today's `knowledge/team/daily-reports/YYYY-MM-DD.md` (creating it from `TPL-Daily-Report.md` if needed, with valid LF `---` YAML frontmatter).
   - Do NOT engrave raw chain-of-thought or uninvolved `IDLE` staff.
