## Requirements

### Requirement: Transactional Fencing and 4-Postcondition Slayer Containment
`internal/store/` MUST reject stale worker commits via `WHERE job_id = ? AND fencing_epoch = ?` conditional updates. `internal/regulators/slayer/` MUST only mark an incident `CONTAINED` when all 4 postconditions hold (cancel/kill confirmed, lease revoked, `fencing_epoch` incremented, worker cordoned).

#### Scenario: Stale fencing_epoch commit is rejected
- **GIVEN** a job whose current `fencing_epoch` is `2`
- **WHEN** a zombie worker attempts to commit with `fencing_epoch = 1`
- **THEN** the conditional update affects `0` rows and returns a conflict error
