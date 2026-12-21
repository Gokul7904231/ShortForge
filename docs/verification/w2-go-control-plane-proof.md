# Wave 2 Proof Report: `sf-w2-go-control-plane-spine`

- **Branch / Worktree:** `feat/w2-go-control-plane-spine` @ `C:/dev/SF-w2-control-plane` (cut from Wave 1 `4a7968ac`)
- **Date:** 2026-12-21
- **Mode:** Strictly `CGO_ENABLED=0` pure Go (zero Docker, zero GCC)

## Gate Results

| Gate | Exit | Result |
| :--- | :---: | :--- |
| `CGO_ENABLED=0 go vet ./...` | `0` | Clean |
| `CGO_ENABLED=0 go test -v ./...` | `0` | **17/17 tests passed** (9 Wave 1 + 8 Wave 2) |
| `TestRBACFailClosedMatrix` (`internal/comms`) | `0` | PASS — `WORKER` ApproveWork, `REMAKER` CloseAudit, `SLAYER` CommitXP, missing correlation_id all denied |
| `TestHubFanOutAndDisconnect` (`internal/sse`) | `0` | PASS |
| `TestFourPostconditionContainment` (`internal/regulators/slayer`) | `0` | PASS — missing any 1 of 4 postconditions blocks `CONTAINED` |
| `TestWFQBurst500BatchInteractiveUnder100ms` (`internal/router`) | `0` | PASS — 10 Interactive admissions under 500 queued Batch jobs **`elapsed=0s`** (`<100ms`) |
| `TestAIMDLimiter` (`internal/router`) | `0` | PASS (`4 -> 5 -> 2`) |
| `TestHedgedStragglerCancelsLoser` (`internal/router`) | `0` | PASS (`0.03s`) — loser context cancelled immediately |
| `TestProviderCatalogAndLifetimeFilter` (`internal/router`) | `0` | PASS — `box1`/`box9` excluded, insufficient lifetime rejected |
| `TestSplitBrainFencingAndRestartPersistence` (`internal/store`) | `0` | PASS (`0.03s`) — stale `epoch=1` rejected (`ErrStaleFencingEpoch`) + quarantined + persisted across reopen |
| `TestSixShardParallelConcat` (`internal/sharding`) | `0` | PASS (`3.17s`, concat `465ms`, `drift=21.3ms`) |
| `TestVerifyMP4PhysicalGates` (`cmd/shortforge-verify`) | `0` | PASS (`6.89s`) |

## Static `CGO_ENABLED=0` Binary Sizes

| Binary | Size (MB) |
| :--- | ---: |
| `services/sf-go/bin/shortforge-server-linux-amd64` | `6.33` |
| `services/sf-go/bin/shortforge-server.exe` | `6.52` |

## Deferred / Honest Notes

- Embedded `nats-server/v2` JetStream (`internal/bus/`), `modernc.org/sqlite` driver swap, `pgx/v5` + `river` Hosted adapter, and `redis/go-redis/v9` Hosted cache remain cleanly swappable behind `Store` / `HotCache` interfaces and are deferred for operator dependency pull without blocking the pure-Go control-plane spine tests.
- `apps/web/` and `services/instabox-agent/agent.py`: **0 diff**.

## Close-Out Results (2026-12-21)

- `CGO_ENABLED=0 go vet ./...`: **exit `0`**
- `CGO_ENABLED=0 go test -v ./...`: **exit `0` — `21/21` tests passed** (9 Wave 1 + 12 Wave 2)
  - `TestLocalHealthzAndRestartPersistence` (`cmd/shortforge-server`, `0.02s`): PASS
  - `TestBusDedupDLQAndFastKill` (`internal/bus`, `0.00s`): PASS — dedup, `SF_DLQ`, kill `<50ms`
  - `TestRepairCapBoundedToTwo` (`internal/regulators/remaker`, `0.00s`): PASS — attempt 3 fails closed
  - `TestSchedulerIdempotencyAndMissedRunCatchUp` (`internal/scheduler`, `0.00s`): PASS
- Hosted adapters (`pgx/v5` + `river`, `redis/go-redis/v9`, external `nats-server/v2`): **`INTERFACE_READY_DEFERRED_DEPLOY`**.
- OpenSpec synced (`LEFTOVER_DELTA_HEADERS=0`) and archived to `openspec/changes/archive/2026-12-21-sf-w2-go-control-plane-spine/`.
