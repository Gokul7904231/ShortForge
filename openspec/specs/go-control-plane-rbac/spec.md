## Requirements

### Requirement: Fail-Closed ConnectRPC RBAC Interceptor
`internal/comms/` MUST enforce `COMMS != AUTHORITY` before any business handler executes, validating caller identity, role matrix (`WORKER` cannot `ApproveWork`, `REMAKER` cannot `CloseAudit`, `SLAYER` cannot `CommitXP` without `OVERSEER`), floor scope, correlation/causation IDs, and `fencing_epoch`.

#### Scenario: Unauthorized role action is rejected fail-closed
- **GIVEN** a caller with role `WORKER`, `REMAKER`, or `SLAYER`
- **WHEN** it invokes `ApproveWork`, `CloseAudit`, or unauthorized `CommitXP`
- **THEN** the interceptor rejects the request before invoking business logic
