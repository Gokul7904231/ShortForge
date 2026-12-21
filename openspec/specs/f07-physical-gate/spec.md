## Requirements

### Requirement: Quarantine-Then-Promote F07 Physical Gate
F06 MUST write rendered MP4 artifacts to staging/quarantine only. `videoUrl` MUST NOT be populated and CAS promotion MUST NOT occur until F07 `auditMediaArtifact` passes physical checks using real media inspection (never synthetic `measurements`).

#### Scenario: F07 physical audit passes and issues Ed25519 receipt
- **GIVEN** a staged MP4 candidate with 6 distinct B2 backgrounds
- **WHEN** F07 runs `auditMediaArtifact`
- **THEN** it verifies `1080x1920`, `30fps`, H.264/AAC, Scene 0 hook at `t=0.5s`, Outro CTA in final `1.5s`, `totalVideoDurationMs >= lastSpokenWordEndMs + 400ms`, zero unplanned dead air `>600ms` outside countdown, zero premature answer reveal, watermark presence, decode smoke, temporal motion diff, and non-empty SHA-256 (`!= e3b0c442...`)
- **AND** only on `PASS` promotes to CAS, issues an Ed25519 receipt, and populates `videoUrl`

#### Scenario: Empty, silent, or corrupt candidate remains quarantined
- **GIVEN** a staged MP4 that fails decode smoke, has empty SHA-256 `e3b0c442...`, contains unplanned dead air `>600ms`, or reveals an answer prematurely
- **WHEN** F07 evaluates the artifact
- **THEN** F07 returns `FAIL`, leaves the artifact quarantined, and leaves `videoUrl` unset

#### Scenario: Publish queue blocks unauthorized bypass
- **GIVEN** a request to `/api/publish/queue` without a valid F07 release authorization receipt
- **WHEN** the route validates release authorization
- **THEN** it fails closed with `403` and does not enqueue the video
