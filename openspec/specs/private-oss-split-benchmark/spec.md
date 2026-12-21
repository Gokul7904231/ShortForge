## Requirements

### Requirement: Edition Split, TLA+ Spec, and Reproducible Benchmarks
The system MUST separate `PRIVATE_HOSTED` and `OPEN_SOURCE_LOCAL` editions explicitly, formalize fencing/retry invariants in `specs/tla/ShortForgeFencing.tla`, and record reproducible local benchmarks in `benchmarks/`.

#### Scenario: Local OSS edition runs with zero cloud credentials
- **GIVEN** `OPEN_SOURCE_LOCAL` edition
- **WHEN** validated by `internal/edition`
- **THEN** it permits local-only execution without cloud API credentials
