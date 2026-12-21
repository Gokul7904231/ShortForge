## Requirements

### Requirement: WFQ Admission, AIMD Concurrency, and Hedged Execution
`internal/router/` MUST enforce WFQ lanes (`Interactive` > `ReMaker` > `Admin` > `Batch`), AIMD dynamic concurrency, and speculative hedged shard execution capped at `<=10%` token-bucket budget with immediate cancellation of the losing attempt.

#### Scenario: 500 queued batch jobs do not starve interactive admission
- **GIVEN** 500 queued `Batch` jobs
- **WHEN** an `Interactive` job is admitted
- **THEN** Interactive admission P95 overhead remains `<100ms`

#### Scenario: Hedged straggler loser is cancelled
- **GIVEN** a primary shard and its hedged clone racing
- **WHEN** the first verified SHA-256 commits
- **THEN** the loser's context is cancelled immediately
