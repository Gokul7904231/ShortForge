# scoped-cohort-waker Specification

## Purpose

TBD - created by archiving change sf-w6-intent-woken-shift-relay. Update Purpose after archive.

## Requirements

### Requirement: Firestore fleet_nodes mirror
The system SHALL mirror awakeSince, lastAsleepAt, status into Firestore fleet_nodes collection for cross-instance state sharing.

#### Scenario: Fleet metadata is mirrored to Firestore
- **GIVEN** a node transitions to AWAKE or ASLEEP
- **WHEN** the fleet mirror writes to the fleet_nodes collection
- **THEN** awakeSince, lastAsleepAt, and status are persisted for cross-instance sharing

### Requirement: Scoped cohort sizing
The system SHALL wake min(ceil(shards/3), 6) workers, scoring sleeping nodes by freshness (longest asleep first). 2 workers for 1 Short.

#### Scenario: One Short wakes two freshest workers
- **GIVEN** 11 sleeping workers with staggered sleep timestamps and a Short with 6 scene shards
- **WHEN** the cohort waker selects workers
- **THEN** it wakes min(ceil(6/3), 6) = 2 workers, choosing the two longest asleep

### Requirement: Burst scaling
On burst (shards > 3), the system SHALL scale cohort up to 6 workers.

#### Scenario: Burst scales cohort to the cap of six
- **GIVEN** a burst with 30 shards
- **WHEN** the cohort waker sizes the cohort
- **THEN** it wakes 6 workers (the cap) rather than all 11
