# go-worker-shard-execution

## ADDED Requirements

### Requirement: Controller-only box1
box1 SHALL NOT run FFmpeg shard encoding; only lossless sharding.Concat and shortforge-verify (F07).

### Requirement: Shard claim endpoints
shortforge-server SHALL expose authenticated shard claim endpoints for shortforge-worker (box2-8, box10-13).

### Requirement: Artifact upload
Workers SHALL render shards with FFmpeg and stream shard bytes + SHA-256 back to box1.

### Requirement: Self-drain
Idle workers SHALL self-drain after 5 minutes with 0 queued shards.
