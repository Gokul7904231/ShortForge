---
name: phase-plan
description: Super-Backlog Pipeline Phase 6 (Plan-Before-Code). Formulates a rigorous, step-by-step technical implementation plan with exact file paths and test harnesses before touching production code.
---

# Super-Backlog: Phase / Plan

Pipeline Phase 6: Plan-before-code.

## Purpose
Produce an unambiguous, fully specified technical plan for a task that has passed the review gate.

## Rules
1. Inspect existing code, dependencies, and interfaces before planning.
2. Outline exact files to edit/create, tests to write, and potential side-effects.
3. Record the plan or design artifact for the task.
4. Obtain human approval of the written plan before touching production code.
5. Once approved, advance phase to implementation:
   `npx sbl phase <taskId> impl`
