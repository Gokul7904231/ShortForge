## Requirements

### Requirement: Bazel-Style Merkle Incremental Scene Caching
Each scene shard MUST be keyed deterministically by `SceneHash = SHA256(AudioHash || VisualHash || ComponentID@Version || LayoutIR || ShaderHash || EncoderProfile)`.

#### Scenario: Editing 1 of 6 scenes recompiles only 1 shard
- **GIVEN** 6 previously cached scene shards
- **WHEN** 1 question/caption changes
- **THEN** 5 shards hit cache and exactly 1 dirty shard is flagged for recompilation
