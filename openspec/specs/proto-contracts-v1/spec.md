## Requirements

### Requirement: Canonical Protobuf Contracts and Naming Lock
`proto/shortforge/v1/` MUST lock enums `Role`, `Floor`, and `MessageKind`, core messages (`CommsEnvelope`, `WorkOrder`, `WorkResult`, `RenderShardSpec`, `NarrationTimingLedger`, `CompositionIRRef`, `SignedVerificationReceipt`, `RepairCase`, `JointHealingSession`), and `WorkerFleetService` using ConnectRPC (`Connect` bidi stream + unary fallbacks). RPC messages MUST NOT contain raw media bytes.

#### Scenario: SignedVerificationReceipt separates digest from signature
- **GIVEN** a verified MP4 artifact
- **WHEN** `SignedVerificationReceipt` is serialized
- **THEN** `content_sha256` holds the media SHA-256 digest and `ed25519_signature` holds the detached `crypto/ed25519` signature with `key_id`

#### Scenario: Codegen outputs Go, TypeScript, and Python stubs
- **GIVEN** `buf.yaml` and `buf.gen.yaml` (or `protoc` fallback)
- **WHEN** codegen runs
- **THEN** `gen/go/`, `gen/ts/`, and `gen/py/` are generated cleanly with zero lint errors
