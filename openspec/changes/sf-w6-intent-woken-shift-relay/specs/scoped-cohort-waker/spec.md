# scoped-cohort-waker

## ADDED Requirements

### Requirement: Firestore fleet_nodes mirror
The system SHALL mirror awakeSince, lastAsleepAt, status into Firestore fleet_nodes collection for cross-instance state sharing.

### Requirement: Scoped cohort sizing
The system SHALL wake min(ceil(shards/3), 6) workers, scoring sleeping nodes by freshness (longest asleep first). 2 workers for 1 Short.

### Requirement: Burst scaling
On burst (shards > 3), the system SHALL scale cohort up to 6 workers.
