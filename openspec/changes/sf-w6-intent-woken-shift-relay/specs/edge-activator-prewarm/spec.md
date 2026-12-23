# edge-activator-prewarm

## ADDED Requirements

### Requirement: Hybrid wake client
The system SHALL provide a shared wake client supporting zero-API-key wake (HTTP ping to box1 /api/health with 3s timeout; peer-wake for workers) and optional InstaBox REST API fallback (/wake -> /resume -> /start) when INSTABOX_API_KEY is configured.

### Requirement: Three-tier cascade
wakeFleetCascade SHALL execute Tier1 (box1 health probe, 3s), Tier2 (ping one awake peer box2-8,10-13 to relay-wake box1 + cohort), Tier3 (Vercel direct API wake).

### Requirement: box9 hard block
The system SHALL reject box9 at the lowest layer, matching InstaBoxContracts INSTABOX_EXCLUDED_NODES.

### Requirement: Debounced pre-warm
The system SHALL enforce a 45s per-cohort cooldown and write to Firestore videos collection before wake, returning 202 Accepted in under 5 seconds.

### Requirement: Speculative pre-warm triggers
QuickGenerateOverlay SHALL fire non-blocking POST /api/instabox/prewarm on modal open; OverseerCommandComposer SHALL fire on mic tap (listening===true).

### Requirement: Real wake state surfacing
FactoryXRayPanel SHALL display WAKING/WARM states from actual worker telemetry with zero fake telemetry.
