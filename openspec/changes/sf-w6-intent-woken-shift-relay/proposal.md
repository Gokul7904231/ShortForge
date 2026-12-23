# Proposal

## Why

InstaBox nodes idle-pause after inactivity, causing 30–45s cold boots during user-facing render requests. There is no shared wake state across Vercel serverless instances, no scoped cohort wake (all-or-nothing), and shard rendering runs FFmpeg on box1, violating the controller-only contract. Wave 6 introduces intent-woken speculative pre-warm, scoped cohort waking with shift-rotation, and Go worker shard offload.

## What Changes

- Add shared wake client (`apps/web/lib/instabox/wake-client.ts`) with 3-tier cascade: Tier1 box1 `/api/health` (3s) → Tier2 peer relay-wake → Tier3 Vercel direct API.
- Add `/api/instabox/prewarm` endpoint returning 202 Accepted <5s with durable Firestore `videos` write before wake.
- Fire non-blocking speculative pre-warm on modal open (QuickGenerateOverlay) and mic tap (OverseerCommandComposer).
- Mirror fleet wake/heartbeat metadata into Firestore `fleet_nodes` for cross-instance state.
- Implement scoped cohort waker: wake `min(ceil(shards/3), 6)` nodes scored by freshness (longest asleep).
- Implement shift-rotation baton: at 7h15m uptime, proactively wake freshest rested node, drain aging node before 8h cliff.
- Offload FFmpeg shard rendering from box1 to `shortforge-worker` (box2–8, box10–13) via authenticated claim + upload; box1 keeps only `sharding.Concat` + `shortforge-verify`.
- Hard-block box9 at lowest layer matching `InstaBoxContracts.ts`.

## Capabilities

### New Capabilities
- `edge-activator-prewarm`: Vercel edge activator + hybrid wake client + speculative pre-warm.
- `scoped-cohort-waker`: Firestore-backed cohort wake scoring and selection.
- `shift-rotation-baton`: Proactive node rotation before 8h InstaBox cooldown cliff.
- `go-worker-shard-execution`: Go server/worker shard claim, render, upload, self-drain.

### Modified Capabilities
- (none — new behavior only)

## Impact

Affected: `apps/web/lib/instabox/`, `apps/web/app/api/instabox/prewarm/`, `apps/web/components/QuickGenerateOverlay.tsx`, `apps/web/components/overseer/presence/OverseerCommandComposer.tsx`, `apps/web/components/overseer/FactoryXRayPanel.tsx`, Firestore `fleet_nodes` collection, `services/sf-go/`, `crates/sf-compositor/`.

Guardrails: `quiz.universal.glass.v1`, `apps/web/vercel.json`, `apps/web/app/landing/*`, `apps/web/app/login/*`, `services/instabox-agent/agent.py` preserved untouched.

Blast radius: new files + additive edits; no breaking changes to existing render pipeline. Rollback: revert new files and edits; fleet state falls back to local JSON.
