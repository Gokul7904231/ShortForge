## Requirements

### Requirement: Thin Zero-Login Factory X-Ray UI Contract
The Factory X-Ray studio view MUST consume live F00–F07 DAG state, Merkle cache-hit badges, active shard worker IDs, OTel latency breakdown, A/V sync drift (ms), and signed Ed25519 F07 receipt from `shortforge-server` without adding orchestration logic to `apps/web/app/api/**`.

#### Scenario: X-Ray view preserves frozen landing and login routes
- **GIVEN** Wave 5 updates
- **WHEN** `git diff --name-only` is checked
- **THEN** `apps/web/app/page.js`, `landing/*`, `login/*`, and `quiz.universal.glass.v1` remain untouched
