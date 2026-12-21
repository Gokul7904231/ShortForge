## Requirements

### Requirement: Pure-Go Local OSS SQLite WAL Mode
`shortforge-server --local` MUST boot using pure-Go `modernc.org/sqlite` WAL, embedded NATS JetStream, and atomic in-memory `HotCache` with `CGO_ENABLED=0` and zero external services.

#### Scenario: Local mode starts cleanly without Docker or Postgres
- **GIVEN** `shortforge-server --local` with a temp SQLite path
- **WHEN** initialized
- **THEN** health check responds `200 OK` and jobs persist across reopen
