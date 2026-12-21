## Requirements

### Requirement: NATS and JetStream Event and Kill Bus
`internal/bus/` MUST support both external `NATS_URL` and an embedded pure-Go `nats-server/v2` instance with JetStream `WorkQueue`, `Nats-Msg-Id` deduplication, and `SF_DLQ` dead-letter routing.

#### Scenario: Embedded JetStream deduplicates duplicate messages
- **GIVEN** two messages published with identical `Nats-Msg-Id`
- **WHEN** consumed from the JetStream stream
- **THEN** only one message is delivered to workers
