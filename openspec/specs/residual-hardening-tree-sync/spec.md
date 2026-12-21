## Requirements

### Requirement: Residual Hardening and Single-Source Tree Parity
No illegal empty-hash (`e3b0c442...`) fallback, hardcoded worker secret default (e.g., `factoryos_basic_secret_default`), or production `SafeSQLite` fabricated write (`{ changes: 1 }`) may remain active. Duplicate render and template trees MUST resolve to one canonical source of truth.

#### Scenario: SafeSQLite missing native binding fails closed
- **GIVEN** `better-sqlite3` native binding is unavailable in a non-dev environment
- **WHEN** `getSafeDatabase()` is called
- **THEN** it throws `SafeSqliteUnavailableError` and never returns fabricated `{ changes: 1 }`

#### Scenario: Hardcoded render-worker secret fallback is absent
- **GIVEN** `RENDER_WORKER_SECRET` / execution secret environment variable is unset
- **WHEN** `services/rendering-engine/basic_render_api.py` or Next.js rendering callback/claim routes handle a request
- **THEN** they fail closed with an error status instead of accepting any committed default secret

#### Scenario: Render and template trees have single canonical source
- **GIVEN** `packages/factoryos-render/` vs `services/instabox-agent/packages/factoryos-render/` and `apps/web/factoryos/core/templates/TemplateProductionPipeline.ts` vs `testing/templates/TemplateProductionPipeline.ts`
- **WHEN** Wave 0 reconciliation completes
- **THEN** duplicate divergence is eliminated while `quiz.universal.glass.v1` remains unchanged
