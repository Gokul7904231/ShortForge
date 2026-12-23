# shift-rotation-baton Specification

## Purpose

TBD - created by archiving change sf-w6-intent-woken-shift-relay. Update Purpose after archive.

## Requirements

### Requirement: Proactive rotation
At 7h15m continuous uptime (awakeSince), the system SHALL wake the freshest rested node, mark the aging node DRAINING, and let it sleep cleanly before the 8-hour InstaBox cooldown cliff.

#### Scenario: 7h15m uptime triggers rotation before the 8h cliff
- **GIVEN** a node has been AWAKE continuously for 7h 15m and a rested sleeping replacement exists
- **WHEN** shift rotation evaluates the fleet
- **THEN** the aging node is marked DRAINING and the freshest rested node is woken

### Requirement: Clean sleep
A DRAINING node SHALL finish in-flight shards before sleeping.

#### Scenario: Draining node finishes in-flight shards before sleeping
- **GIVEN** a node marked DRAINING with an in-flight shard
- **WHEN** the shard completes
- **THEN** the node sleeps cleanly after draining rather than dropping the shard
