# Tasks

## 1. Wake Client & Pre-Warm Endpoint

- [x] 1.1 Implement `apps/web/lib/instabox/wake-client.ts` with wakeMachine + wakeFleetCascade + canPrewarm + cohortSize; verify `npx tsc --noEmit` passes
- [x] 1.2 Implement `/api/instabox/prewarm` route returning 202 <5s; verify curl returns 202

## 2. Speculative Pre-Warm Triggers

- [x] 2.1 Wire prewarm POST into QuickGenerateOverlay useEffect([isOpen]); verify network tab shows call on modal open
- [x] 2.2 Wire prewarm POST into OverseerCommandComposer onListeningStateChange(true); verify on mic tap

## 3. Fleet Nodes & Cohort Waker

- [x] 3.1 Create Firestore `fleet_nodes` mirror module; verify typecheck
- [x] 3.2 Implement cohort sizing min(ceil(shards/3),6) with freshness scoring; verify unit test
- [x] 3.3 Implement shift-rotation at 7h15m; verify unit test

## 4. Go Worker Shard Offload

- [x] 4.1 Scaffold services/sf-go cmd/server + worker with health endpoints; verify `go build ./...`
- [x] 4.2 Add shard claim + upload endpoints to server; verify endpoint responds
- [x] 4.3 Implement worker self-drain after 5m idle; verify logic
- [x] 4.4 Scaffold crates/sf-compositor Cargo.toml; verify cargo check

## 5. Verification

- [x] 5.1 Typecheck apps/web (`npx tsc --noEmit`); verify zero errors
- [x] 5.2 Verify guardrail files untouched via git diff

## Workflow follow-up

- Archive the change after review requirements satisfied.
- Verify archived result.
