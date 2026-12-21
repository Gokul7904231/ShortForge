## Requirements

### Requirement: Safe Non-Blocking OTLP Telemetry Exporter
`internal/telemetry/` MUST export OTLP HTTP traces/scores while enforcing 4 guardrails: drop `/healthz` and 2s heartbeats, redact all 11 secret classes via `internal/okf`, forbid raw media bytes in spans, and drop-on-full asynchronously so outages add `0ms` to renders.

#### Scenario: Secret and heartbeat filtering before export
- **GIVEN** a heartbeat span and a span containing a GitHub PAT
- **WHEN** submitted to the telemetry exporter
- **THEN** the heartbeat span is dropped and the PAT is redacted to `[REDACTED:GITHUB_PAT]`
