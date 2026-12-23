# go-worker-shard-execution Specification

## Purpose

TBD - created by archiving change sf-w6-intent-woken-shift-relay. Update Purpose after archive.

## Requirements

### Requirement: Controller-only box1
box1 SHALL NOT run FFmpeg shard encoding; only lossless sharding.Concat and shortforge-verify (F07).

#### Scenario: box1 fails without a worker instead of encoding locally
- **GIVEN** a render job with dirty shards and no worker claims them
- **WHEN** the shard wait timeout elapses
- **THEN** the job fails with RENDER_SHARD_TIMEOUT and box1 produces no local scene shard file

### Requirement: Shard claim endpoints
shortforge-server SHALL expose authenticated shard claim endpoints for shortforge-worker (box2-8, box10-13).

#### Scenario: Authenticated worker claims a dirty shard; box9 is rejected
- **GIVEN** a running render with dirty shards
- **WHEN** an authenticated worker (box2-8, box10-13) POSTs /api/v1/shards/claim
- **THEN** it receives one shard assignment, while a box9 claim receives 403 BOX9_EXCLUDED

### Requirement: Artifact upload
Workers SHALL render shards with FFmpeg and stream shard bytes + SHA-256 back to box1.

#### Scenario: Worker uploads shard bytes with matching SHA-256
- **GIVEN** a claimed shard rendered by a worker
- **WHEN** the worker POSTs the shard bytes with X-Shard-SHA256
- **THEN** the server verifies the digest, stores the shard, and rejects a mismatched digest with 422

### Requirement: Self-drain
Idle workers SHALL self-drain after 5 minutes with 0 queued shards.

#### Scenario: Idle worker self-drains after 5 minutes
- **GIVEN** a worker with zero queued shards for 5 minutes
- **WHEN** the shard loop checks its idle timer
- **THEN** it drains cleanly and exits
