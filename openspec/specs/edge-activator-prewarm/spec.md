# edge-activator-prewarm Specification

## Purpose

TBD - created by archiving change sf-w6-intent-woken-shift-relay. Update Purpose after archive.

## Requirements

### Requirement: Hybrid wake client
The system SHALL provide a shared wake client supporting zero-API-key wake (HTTP ping to box1 /api/health with 3s timeout; peer-wake for workers) and optional InstaBox REST API fallback (/wake -> /resume -> /start) when INSTABOX_API_KEY is configured.

#### Scenario: Zero-API-key wake pings box1 health before REST
- **GIVEN** INSTABOX_API_KEY is not configured
- **WHEN** the shared wake client targets box1
- **THEN** it probes box1 /api/health with a 3s timeout and performs a peer-wake instead of calling the InstaBox REST API

#### Scenario: Optional REST fallback walks wake, resume, start
- **GIVEN** INSTABOX_API_KEY is configured and the machine is manually paused
- **WHEN** the REST wake call receives a retryable status (400/409/422)
- **THEN** the client falls back /wake -> /resume -> /start until one returns success

### Requirement: Three-tier cascade
wakeFleetCascade SHALL execute Tier1 (box1 health probe, 3s), Tier2 (ping one awake peer box2-8,10-13 to relay-wake box1 + cohort), Tier3 (Vercel direct API wake).

#### Scenario: Cascade falls through tiers when box1 is unreachable
- **GIVEN** box1 /api/health is unreachable and the peer relay fails
- **WHEN** wakeFleetCascade runs
- **THEN** it executes Tier 1 (3s health probe), then Tier 2 (one awake peer relay), then Tier 3 (Vercel direct API wake) in order

### Requirement: box9 hard block
The system SHALL reject box9 at the lowest layer, matching InstaBoxContracts INSTABOX_EXCLUDED_NODES.

#### Scenario: box9 rejected before any network call
- **GIVEN** a wake target of box9 or instabox-box9
- **WHEN** wakeMachine, cohort selection, or shift rotation evaluates the node
- **THEN** the node is rejected as blocked and no fetch is issued

### Requirement: Debounced pre-warm
The system SHALL enforce a 45s per-cohort cooldown and write to Firestore videos collection before wake, returning 202 Accepted in under 5 seconds.

#### Scenario: Second pre-warm within 45s is debounced
- **GIVEN** a cohort pre-warmed less than 45 seconds ago
- **WHEN** POST /api/instabox/prewarm is called again for that cohort
- **THEN** the route returns 202 Accepted without triggering another wake, and the Firestore videos write happens before wake on the first call

### Requirement: Speculative pre-warm triggers
QuickGenerateOverlay SHALL fire non-blocking POST /api/instabox/prewarm on modal open; OverseerCommandComposer SHALL fire on mic tap (listening===true).

#### Scenario: Modal open and mic tap fire pre-warm
- **GIVEN** the QuickGenerateOverlay is opened or the OverseerCommandComposer mic is tapped
- **WHEN** isOpen becomes true or onListeningStateChange(true) fires
- **THEN** a non-blocking POST /api/instabox/prewarm is issued without blocking the UI

### Requirement: Real wake state surfacing
FactoryXRayPanel SHALL display WAKING/WARM states from actual worker telemetry with zero fake telemetry.

#### Scenario: X-Ray shows WAKING or WARM from live telemetry
- **GIVEN** a live factory snapshot with active workers or an in-flight job
- **WHEN** FactoryXRayPanel renders
- **THEN** it displays WARM when workers are active and WAKING while a job is queued/rendering, derived only from real telemetry
