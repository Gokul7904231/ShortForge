## Requirements

### Requirement: Token-Budgeted ContextCompiler with Zero CoT Persistence
`internal/okf/` MUST provide a deterministic `ContextCompiler` enforcing token budgets (`REFLEX: 500`, `DELIBERATE: 4000`, `DEEP: 15000`) with zero chain-of-thought persistence.

#### Scenario: Output never exceeds tier token budget
- **GIVEN** a large subgraph exceeding `15,000` estimated tokens
- **WHEN** compiled under `REFLEX`, `DELIBERATE`, or `DEEP`
- **THEN** the emitted context stays strictly within `500`, `4000`, or `15000` tokens respectively
