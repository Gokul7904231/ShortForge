---
id: TASK-17
title: Triage 198 pre-existing failing tests in the full vitest suite
status: To Do
assignee: []
created_date: '2026-12-11T00:00:00Z'
updated_date: '2026-12-11T00:00:00Z'
labels:
  - triage
  - testing
dependencies: []
priority: medium
type: bug
ordinal: 17000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The full suite (`npm test` in `apps/web`, vitest) is not green independently of the
render/voice work on `feat/flagship-999`: 103 test files failed / 258 passed and
198 individual tests failed / 1631 passed (run recorded 2026-12-10 during the F06
render investigation).

Failure clusters seen so far:

- treasury kernel / permit lifecycle suites
- policy-snapshot suites
- YouTube publish-policy suites
- staging-runtime suites
- e2e timeouts (slow locator/await paths)

These failures are unrelated to the F06 renderer fixes (encoder flags, sample-exact
audio, loudness) and the Kokoro voice wiring; both of those were verified green in
their focused suites and with `tsc --noEmit` clean.

Note: the `backlog` / `sbl` CLIs abort with `spawn EFTYPE` in this environment
(node_modules/backlog.md/cli.js), so this task file was authored directly instead
of through the CLI.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Reproduce the full-suite run and record the exact failing file/test inventory (counts + names) in this task
- [ ] #2 Classify every failure as: real defect, stale expectation, missing fixture/env, or intentional skip; no "unknown" bucket left
- [ ] #3 Fix or explicitly quarantine each cluster with a linked issue/commit
- [ ] #4 Full `npm test` run is green or every remaining red is documented with a reason
<!-- AC:END -->
