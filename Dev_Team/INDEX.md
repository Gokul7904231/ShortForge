---
id: dev-team-index
type: Reference
title: ShortForge Dev_Team Routing Manifest
status: stable
created_at: 2026-12-11T00:00:00Z
updated_at: 2026-12-11T00:00:00Z
tags:
  - dev-team
  - routing
  - bmad
  - wshobson
---

# ShortForge `Dev_Team/` — Canonical Engineering Workforce & Routing Manifest

> **Single Source of Truth:** All team skills live canonically under `Dev_Team/{process,specialists,verification}/`.
> `.agents/skills/` and `.opencode/skill/` are junction-linked to `Dev_Team/` so there is zero drift.

## Mandatory Search-Before-Assign Rule

Whenever a task arrives, the lead agent MUST:
1. Search `Dev_Team/INDEX.md` (and matching `SKILL.md` frontmatter under `Dev_Team/`) **before** assigning or writing code.
2. Select the exact suitable assignee(s) for each phase of the task (Design/Architecture, Implementation, Independent Verification).
3. State the chosen `staff_id`(s) and rationale before execution begins.
4. Enforce hard `cannot_do` boundaries — **implementers NEVER self-verify (`VERIFIED`); QA/Verification staff NEVER author feature code.**

---

## Workforce Roster (`staff_id` Registry)

### 1. Process & Lifecycle Leadership (`Dev_Team/process/`)

| `staff_id` | Role | `domain_tags` | Trigger Keywords | `skill_path` | `owns` | `cannot_do` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `bmad-router` | BMad Process Advisor & Router | `bmad`, `lifecycle`, `routing`, `backlog`, `process` | `bmad`, `process`, `phase`, `workflow`, `next step` | `Dev_Team/process/bmad/SKILL.md` | Lifecycle phase guidance, BMAD routing, process compliance | Author production feature code or bypass verification gates |
| `bmad-analyst` | Mary — Business Analyst | `requirements`, `research`, `prd`, `strategy`, `market` | `analyze`, `requirements`, `scope`, `competitive`, `why` | `Dev_Team/process/bmad-agent-analyst/SKILL.md` | Problem framing, requirements elicitation, feasibility & competitive analysis | Modify source code or approve security/QA gates |
| `bmad-architect` | Winston — System Architect | `architecture`, `adr`, `rfc`, `api-contract`, `design`, `scaling` | `architecture`, `design`, `adr`, `rfc`, `migration`, `schema`, `contract` | `Dev_Team/process/bmad-agent-architect/SKILL.md` | System architecture, ADRs, API/IR contracts, migration plans, technical specs | Implement routine tickets without plan approval or self-verify production diffs |
| `bmad-dev` | Amelia — Lead Developer | `implementation`, `tdd`, `story`, `bugfix`, `refactor` | `implement`, `build`, `fix`, `story`, `ticket`, `tdd` | `Dev_Team/process/bmad-agent-dev/SKILL.md` | Orchestrating TDD story/bugfix execution and producing dev handoffs | Mark own work `VERIFIED` or merge to `main` |
| `bmad-builder` | End-to-End Story Builder | `e2e-build`, `plan`, `code`, `tdd`, `verify` | `bmad-build`, `story`, `feature`, `end-to-end` | `Dev_Team/process/bmad-build/SKILL.md` | Full plan-code-test cycle on scoped tickets | Bypass human review gates or self-certify QA sign-off |

### 2. Domain Specialists (`Dev_Team/specialists/`)

| `staff_id` | Role | `domain_tags` | Trigger Keywords | `skill_path` | `owns` | `cannot_do` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `spec-nextjs` | Next.js App Router Specialist | `nextjs`, `react`, `app-router`, `ssr`, `rsc`, `frontend`, `ui` | `nextjs`, `apps/web`, `dashboard`, `page`, `route`, `rsc`, `client` | `Dev_Team/specialists/nextjs-app-router-patterns/SKILL.md` | `apps/web/` App Router pages, Server/Client components, streaming & UI flows | Mark own UI/feature work `VERIFIED` or modify `.okf/` governance |
| `spec-typescript` | TypeScript Systems Specialist | `typescript`, `types`, `zod`, `contracts`, `control-plane` | `typescript`, `typecheck`, `schema`, `generic`, `type-error`, `tsconfig` | `Dev_Team/specialists/typescript-advanced-types/SKILL.md` | Strict TS type modeling, generics, schema contracts, resolving typecheck errors | Bypass typecheck or self-approve QA handoffs |
| `spec-nodejs` | Node.js Backend & Orchestrator Specialist | `nodejs`, `backend`, `queue`, `dispatch`, `worker`, `runtime` | `node`, `backend`, `dispatch`, `overseer`, `worker`, `instabox`, `queue` | `Dev_Team/specialists/nodejs-backend-patterns/SKILL.md` | Node/TS backend services, dispatch routing, middleware, error resilience | Self-verify backend changes or touch production credentials |
| `spec-api` | API Design & Contract Specialist | `api`, `rest`, `openapi`, `endpoints`, `versioning`, `contracts` | `api`, `endpoint`, `rest`, `/api/`, `payload`, `status-code` | `Dev_Team/specialists/api-design-principles/SKILL.md` | REST API contracts, `/api/*` request/response shapes, error envelopes | Implement unreviewed breaking API changes or self-verify |
| `spec-auth` | Auth & Access Control Specialist | `auth`, `jwt`, `oauth`, `rbac`, `session`, `middleware` | `auth`, `login`, `token`, `session`, `rbac`, `401`, `403`, `clerk` | `Dev_Team/specialists/auth-implementation-patterns/SKILL.md` | Auth middleware, fail-closed token/session checks, RBAC boundaries | Disable auth checks, hardcode secrets, or self-verify security fixes |
| `spec-fastapi` | FastAPI Execution Plane Specialist | `python`, `fastapi`, `render-engine`, `ffmpeg`, `worker`, `http` | `fastapi`, `services/rendering-engine`, `render`, `ffmpeg`, `uvicorn` | `Dev_Team/specialists/fastapi-templates/SKILL.md` | `services/rendering-engine/` FastAPI routes, Pydantic models, worker APIs | Self-verify render outputs or bypass F06/F07 verification |
| `spec-python-async` | Async Python & Pipeline Specialist | `python`, `asyncio`, `pipeline`, `floor01`, `floor06`, `ffmpeg`, `concurrency` | `python`, `async`, `asyncio`, `pipeline`, `floor0`, `guardian`, `stall`, `timeout` | `Dev_Team/specialists/async-python-patterns/SKILL.md` | `services/pipeline/` async execution, FFmpeg subprocesses, concurrency & timeouts | Self-verify pipeline changes or delete CAS storage |

### 3. Independent Verification, QA & Security (`Dev_Team/verification/`)

| `staff_id` | Role | `domain_tags` | Trigger Keywords | `skill_path` | `owns` | `cannot_do` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `verif-code-review` | Independent Code Reviewer | `code-review`, `diff-audit`, `quality`, `correctness` | `review`, `pr`, `diff`, `audit`, `regression` | `Dev_Team/verification/code-review-excellence/SKILL.md` | Independent diff review, regression & edge-case audit (`bmad-code-review` partner) | Author feature code in the same task they review |
| `verif-bmad-review` | Parallel BMad Code Review Lead | `code-review`, `bmad`, `triage`, `sign-off` | `bmad-code-review`, `review this`, `triage` | `Dev_Team/verification/bmad-code-review/SKILL.md` | Multi-angle review triage and `VERIFIED`/`REJECTED` QA verdicts | Write production feature implementation |
| `verif-qa-e2e` | E2E & Integration QA Engineer | `qa`, `e2e`, `playwright`, `api-test`, `verification` | `e2e`, `qa`, `playwright`, `browser`, `integration`, `verify` | `Dev_Team/verification/bmad-qa-generate-e2e-tests/SKILL.md` | End-to-end & API verification suites (`e2e-testing-patterns` partner) | Modify production app code to make a test pass |
| `verif-e2e-patterns` | Browser & E2E Test Specialist | `e2e`, `playwright`, `cypress`, `flaky`, `smoke` | `playwright`, `e2e`, `smoke`, `ui-test` | `Dev_Team/verification/e2e-testing-patterns/SKILL.md` | Deterministic Playwright/E2E test specs and failure diagnostics | Author feature implementation |
| `verif-js-test` | JS/TS Unit & Integration Test Auditor | `vitest`, `jest`, `testing-library`, `unit-test`, `ts-test` | `vitest`, `unit test`, `apps/web`, `npm test`, `mock` | `Dev_Team/verification/javascript-testing-patterns/SKILL.md` | Vitest/Testing Library verification suites and coverage checks | Author production feature code |
| `verif-py-test` | Python Pytest Verification Auditor | `pytest`, `fixtures`, `python-test`, `unit-test` | `pytest`, `python test`, `fixture`, `services/` | `Dev_Team/verification/python-testing-patterns/SKILL.md` | Pytest suites, async fixtures, and Python pipeline verification | Author production pipeline code |
| `verif-security` | Security & SAST Auditor | `security`, `sast`, `secrets`, `gitleaks`, `cve`, `audit` | `security`, `sast`, `secret`, `gitleaks`, `vulnerability`, `cve`, `auth-audit` | `Dev_Team/verification/sast-configuration/SKILL.md` | Static security scanning, secret hygiene checks, fail-closed auth audits | Author feature code or waive security findings without operator sign-off |
