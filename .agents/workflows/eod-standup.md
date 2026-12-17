---
description: End-of-Day Obsidian Vault engraving strictly for staff members who worked today, plus vault lint validation.
---

# `/eod-standup` — End-of-Day Vault Engraving (Worked Staff Only)

> **Obsidian CLI vs. File I/O:** Prefer `obsidian` CLI if `obsidian version` succeeds; otherwise use direct Markdown file I/O inside `knowledge/team/`.

## Execution Steps

1. **Open or Create Today's Report:**
   - Target `knowledge/team/daily-reports/YYYY-MM-DD.md` (create from `knowledge/team/templates/TPL-Daily-Report.md` if absent, using LF line endings).
2. **Verify Worked-Staff-Only Engravings:**
   - Ensure **every `staff_id` from `Dev_Team/` that executed, reviewed, or contributed to work today** has a finalized concise summary (Task ID, Files/Commit SHAs, Deterministic Evidence, Handoffs, Open Blockers).
   - **Omit all staff who did not work today.** Zero `IDLE` blocks.
   - Update YAML frontmatter `worked_staff`, `completed_count`, `blocked_count`, `top_blocker`, and `updated_at`.
3. **Write Executive Rollup:**
   - Finalize the `## Executive Rollup` section at the top of `YYYY-MM-DD.md` (Worked Staff list, Completed vs. In-Progress vs. Blocked, Top Blocker, Tomorrow's Priority #1).
4. **Run Deterministic Vault Validation:**
   - Run `npm run obsidian:lint` and `npm run obsidian:graph-validate` to confirm valid YAML frontmatter and Bases compatibility.
