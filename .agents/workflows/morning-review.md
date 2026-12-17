---
description: Mandatory Start-of-Day Obsidian Vault review & repo readiness briefing before any coding begins.
---

# `/morning-review` — Mandatory Start-of-Day Vault Review

> **Obsidian CLI vs. File I/O:** If `obsidian version` succeeds, prefer `obsidian read`, `obsidian append`, `obsidian search`, and `obsidian base:query`. Otherwise (default fallback when Obsidian CLI is absent/closed), use direct Markdown file I/O inside `knowledge/team/`.

## Execution Steps (Run Before Any Code Edits)

1. **Read Latest Engraved Report & Board:**
   - Read the latest file in `knowledge/team/daily-reports/` (or note if none exists yet).
   - Inspect `knowledge/team/dashboards/Team-Board.base` and scan `knowledge/team/handoffs/` for any `HANDOFF-*.md` with `handoff_status: pending`, `in-review`, or `blocked`.
2. **Deterministic Repo Reality Check:**
   - Run:
     - `git branch --show-current`
     - `git status --short`
     - `git worktree list`
3. **Log Concise Morning Review:**
   - Append a concise entry to `knowledge/team/01-MORNING-BRIEF-LOG.md` using `knowledge/team/templates/TPL-Morning-Review.md` (no raw chain-of-thought).
4. **Brief the Founder:**
   - Present a crisp summary: active branch/worktrees, carried-over blockers, open handoffs, Priority #1, and `READY` vs `BLOCKED` status.
