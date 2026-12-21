## Requirements

### Requirement: Static CGO-Disabled Go Worker Daemon
`services/sf-go/cmd/shortforge-worker/` MUST compile with `CGO_ENABLED=0`, discover hardware capabilities at runtime (fail closed if unreadable, no hardcoded GPU SKUs), renew leases with monotonic `fencing_epoch` every `2s`, drain cleanly on `SIGTERM`, hard-kill FFmpeg process trees on lease revocation, enforce SSRF blocking and `500 MB` streaming PUT caps, and run pre-upload H.264/HEVC+AAC checks.

#### Scenario: Lease revocation kills entire FFmpeg process tree
- **GIVEN** an active child process spawned during a render job
- **WHEN** the lease is revoked or expires
- **THEN** Linux sends negative-PID `SIGKILL` (`Setpgid: true`, `<10ms`) or Windows terminates the Job Object / process tree (`taskkill /T /F`)
- **AND** zero orphan child processes remain

#### Scenario: Oversized or SSRF asset URL is rejected
- **GIVEN** an upload exceeding `500 MB` or an external asset URL resolving to a private/loopback IP
- **WHEN** the worker handles the transfer
- **THEN** it aborts fail-closed without buffering the full payload or dialing the blocked address
