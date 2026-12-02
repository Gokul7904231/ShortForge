---
name: phase-spec
description: Super-Backlog Pipeline Phase 4/5 (Spec-to-Backlog & Review Gate). Decomposes approved design/intent into discrete Backlog.md tasks with measurable acceptance criteria, tagged with 'phase/spec'. Enforces human review gate before implementation.
---

# Super-Backlog: Phase / Spec

Pipeline Phase 4 & 5: Spec-to-backlog and review gate.

## Purpose
Decompose an approved architectural intent or design into discrete, well-specified Backlog tasks with explicit acceptance criteria.

## Rules
1. Every task is created via:
   `npx backlog task create "<Title>" -d "<Context/Goal>" --ac "<Criterion 1>" --ac "<Criterion 2>" --type feature --labels "feature,phase/spec" -m "<Milestone>"`
2. Set dependencies where applicable: `--dep <taskId>`
3. Never start coding while a task is in `phase/spec`.
4. The task must pass human review of acceptance criteria before advancing to `phase/plan`:
   `npx sbl phase <taskId> plan`
