---
id: team-roster
type: Reference
title: ShortForge Engineering Team Roster
status: stable
sf_lifecycle: active
sf_epistemic_state: sourced
sf_verification_state: verified
created_at: 2026-12-11T00:00:00Z
updated_at: 2026-12-11T00:00:00Z
tags:
  - team
  - roster
  - governance
team_doc_type: roster
---

# ShortForge Engineering Team — Obsidian Roster Mirror

> **Canonical Source of Truth:** [`Dev_Team/INDEX.md`](../../Dev_Team/INDEX.md)  
> This vault note mirrors the canonical `Dev_Team/` roster for Obsidian navigation and enforces strict authority boundaries.

## Non-Negotiable Authority Boundaries

1. **Brain-Only AI Principle:** Agents reason, search `Dev_Team/`, and propose plans/diffs. Deterministic software (`.git`, `.okf/`, `npm run okf:authority`, Vitest, Pytest, `obsidian:lint`) owns execution truth.
2. **Search-Before-Assign:** Every task MUST be routed by searching `Dev_Team/INDEX.md` and `SKILL.md` frontmatter before any edits begin.
3. **Zero Self-Verification:**
   - Implementers (`bmad-dev`, `bmad-builder`, `spec-*`) write `knowledge/team/handoffs/HANDOFF-<TASK-ID>-DEV.md` and **NEVER** mark their own work `VERIFIED`.
   - Independent Verification (`verif-*`) audits diffs/tests independently and writes `knowledge/team/handoffs/HANDOFF-<TASK-ID>-QA.md` (`VERIFIED` or `REJECTED`).
   - Verification staff **NEVER** author feature code in tasks they verify.
4. **Worked Staff Only:** Daily reports in `knowledge/team/daily-reports/YYYY-MM-DD.md` engrave **only** staff who executed, reviewed, or contributed work that day. Zero `IDLE` blocks.

## Roster Categories (See `Dev_Team/INDEX.md` for Full Table)

- **Process (`Dev_Team/process/`):** `bmad-router`, `bmad-analyst`, `bmad-architect`, `bmad-dev`, `bmad-builder`
- **Specialists (`Dev_Team/specialists/`):** `spec-nextjs`, `spec-typescript`, `spec-nodejs`, `spec-api`, `spec-auth`, `spec-fastapi`, `spec-python-async`
- **Verification (`Dev_Team/verification/`):** `verif-code-review`, `verif-bmad-review`, `verif-qa-e2e`, `verif-e2e-patterns`, `verif-js-test`, `verif-py-test`, `verif-security`
