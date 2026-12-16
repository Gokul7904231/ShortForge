---
id: daily-report-{{YYYY-MM-DD}}
type: Reference
title: Daily Engineering Report — {{YYYY-MM-DD}}
status: stable
sf_lifecycle: active
sf_epistemic_state: observed
sf_verification_state: verified
created_at: "{{YYYY-MM-DD}}T00:00:00Z"
updated_at: "{{YYYY-MM-DD}}T23:59:00Z"
tags:
  - team
  - daily-report
team_doc_type: daily-report
report_date: "{{YYYY-MM-DD}}"
worked_staff:
  - "{{staff_id}}"
completed_count: 0
blocked_count: 0
top_blocker: "none"
---

# Daily Engineering Report — {{YYYY-MM-DD}}

> **Rule:** Engrave **ONLY** staff members from `Dev_Team/` who actually executed, reviewed, or contributed to work on `{{YYYY-MM-DD}}`. Do NOT include `IDLE` or uninvolved staff blocks.

## Executive Rollup

- **Worked Staff:** `{{comma-separated worked staff_ids}}`
- **Completed:** {{completed_count}}
- **In-Progress:** {{in_progress_count}}
- **Blocked:** {{blocked_count}}
- **Top Blocker:** {{top_blocker}}
- **Tomorrow's Priority #1:** {{priority_1}}

---

## Worked Staff Engravings

<!-- Append one TPL-Work-Engraving block per staff_id who worked today. Omit all uninvolved staff. -->
