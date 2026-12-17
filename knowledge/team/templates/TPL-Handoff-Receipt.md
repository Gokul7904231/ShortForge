---
id: handoff-{{task-id}}-{{stage-lower}}
type: Reference
title: Handoff — {{TASK-ID}} ({{STAGE}})
status: draft
sf_lifecycle: active
sf_epistemic_state: observed
sf_verification_state: unverified
created_at: "{{YYYY-MM-DDTHH:MM:SSZ}}"
updated_at: "{{YYYY-MM-DDTHH:MM:SSZ}}"
tags:
  - team
  - handoff
team_doc_type: handoff
task_id: "{{TASK-ID}}"
assignee: "{{staff_id}}"
handoff_stage: "{{DEV | QA}}"
handoff_status: "{{pending | in-review | blocked | VERIFIED | REJECTED}}"
---

# Handoff Receipt — `{{TASK-ID}}` (`{{STAGE}}`)

- **From (`staff_id`):** `{{from_staff_id}}`
- **To (`staff_id`):** `{{to_staff_id}}`
- **Branch / Worktree:** `{{branch}}`
- **Files Changed:**
  - `{{path/to/file}}`
- **Commit SHA:** `{{sha | uncommitted}}`
- **Deterministic Evidence:**
  - `{{command}}` -> `{{exact pass/fail output}}`
- **Verdict / Next Action:** `{{pending QA | VERIFIED | REJECTED: reason}}`
