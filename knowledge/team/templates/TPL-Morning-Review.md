---
id: tpl-morning-review
type: Reference
title: Template — Morning Review
status: stable
sf_lifecycle: active
sf_epistemic_state: sourced
sf_verification_state: verified
created_at: 2026-12-11T00:00:00Z
updated_at: 2026-12-11T00:00:00Z
tags:
  - team
  - template
  - morning-review
team_doc_type: template
---

## Morning Review — {{YYYY-MM-DD}}

- **Branch / Worktree:** `{{branch}}`
- **Working Tree:** `{{git status summary}}`
- **Previous Report:** [[daily-reports/{{PREV_YYYY-MM-DD}}]]
- **Open Handoffs (`pending` / `blocked`):**
  - {{HANDOFF-TASK-ID-STAFF | none}}
- **Carried-Over Blockers:**
  - {{blocker | none}}
- **Today's Priority #1:** {{priority}}
- **Readiness:** `READY` | `BLOCKED`
