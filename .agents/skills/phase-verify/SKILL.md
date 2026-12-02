---
name: phase-verify
description: Super-Backlog Pipeline Phase 8/9 (Verification & Final Summary). Executes authoritative validation gates (unit tests, typecheck, lint, physical evidence), compiles proof, and settles tasks to Done.
---

# Super-Backlog: Phase / Verify

Pipeline Phase 8 & 9: Verification, evidence compilation, and task completion.

## Purpose
Prove that the task satisfies all acceptance criteria and quality gates with concrete execution evidence.

## Rules
1. Execute the project's actual test suites and verification gates.
2. Record evidence (command outputs, test passes, logs).
3. Once all acceptance criteria pass with proof, advance task to done:
   `npx sbl phase <taskId> done`
   `npx backlog task edit <taskId> -s "Done"`
4. Merge or land changes according to git policy.
