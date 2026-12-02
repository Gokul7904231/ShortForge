---
name: phase-impl
description: Super-Backlog Pipeline Phase 7 (TDD Implementation). Executes the approved plan using Test-Driven Development (failing test first, then minimal implementation), isolated per task.
---

# Super-Backlog: Phase / Impl

Pipeline Phase 7: TDD Implementation.

## Purpose
Implement the task strictly against the approved plan and acceptance criteria.

## Rules
1. Write or update tests demonstrating the required behavior before implementation code where applicable.
2. Keep edits minimal, adhering to Ponytail principles: fix root causes, reuse existing code, no over-engineering.
3. Keep task in `In Progress` status: `npx backlog task edit <taskId> -s "In Progress"`.
4. Once code is implemented, advance phase to verification:
   `npx sbl phase <taskId> verify`
