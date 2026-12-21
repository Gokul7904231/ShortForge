## Requirements

### Requirement: Standalone shortforge-verify CLI with Ed25519 Receipts
`services/sf-go/cmd/shortforge-verify/` MUST compile with `CGO_ENABLED=0` and validate MP4 container/atoms, `1080x1920` `30fps` H.264/AAC, decode smoke, multi-timestamp temporal motion diff, audio silence/LUFS floor, A/V sync drift `<30ms`, non-empty SHA-256 (`!= e3b0c442...`), and detached `crypto/ed25519` `sign` and `verify` subcommands.

#### Scenario: Frozen 1-frame video or tampered receipt fails verification
- **GIVEN** a frozen 1-frame MP4 or a receipt whose `ed25519_signature` does not match `content_sha256`
- **WHEN** `shortforge-verify` executes
- **THEN** it exits non-zero and refuses to issue a PASS verdict
