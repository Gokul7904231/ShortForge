# Wave 5 Proof Report: `sf-w5-studio-ux-shadow-ai-split`

- **Branch / Worktree:** `feat/w5-studio-ux-shadow-ai-split` @ `C:/dev/SF-w5-studio-split` (cut from Wave 4 `7ac74b14`)
- **Date:** 2026-12-21
- **Mode:** Strictly `CGO_ENABLED=0` pure Go + zero-dependency Rust

## Packages & Artifacts Added

- `services/sf-go/internal/telemetry/` — OTLP HTTP exporter with 4 guardrails (drop `/healthz` & heartbeats, 11-class secret redaction via `internal/okf`, zero raw media bytes, non-blocking drop-on-full async queue)
- `services/sf-go/internal/shadow/` — Advisory-only `DecisionLedger` (`shadowRoutingDisagreementRate`, cannot override deterministic verdicts or `box9` quarantine)
- `services/sf-go/internal/edition/` — Explicit `PRIVATE_HOSTED` vs `OPEN_SOURCE_LOCAL` edition gate
- `services/sf-go/internal/mcpgate/` — `SelectedMcpGateway` (Playwright host allowlist, Guardian cert for mutating calls, AGPL block on `mcp.comfyui.visual` in `PRIVATE_HOSTED`, MCP denied F07 authority)
- `services/sf-go/cmd/shortforge-server/` — Zero-login read-only `GET /api/v1/xray` endpoint
- `specs/tla/ShortForgeFencing.tla` — Formal TLA+ state-machine spec (`TypeOK`, `FencingMonotonic`, `BoundedRetries`, `NoUnverifiedPublish`, `Box9Excluded`)
- `benchmarks/results-w5.json` & `benchmarks/README.md` — Reproducible local measurements (`nvenc_v1: NOT_PROVISIONED_LOCAL`, `apps/web/node_modules: absent`)

## Guardrails

- `apps/web/`, `services/instabox-agent/agent.py`, `quiz.universal.glass.v1`: **`0` diff**.
- `cmd/shortforge-worker`: `0` imports from `internal/graph`, `internal/okf`, `internal/shadow`, or `internal/mcpgate`.

## Verification Results (2026-12-21)

- `WORKER_FORBIDDEN_DEPS=False` (`cmd/shortforge-worker` has `0` imports from `internal/graph`, `internal/okf`, `internal/shadow`, `internal/mcpgate`)
- `CGO_ENABLED=0 go vet ./...`: exit **`0`**
- `CGO_ENABLED=0 go test ./...`: exit **`0`** (**21/21 tested packages passed**, including `telemetry`, `shadow`, `edition`, `mcpgate`, and `cmd/shortforge-server` `/api/v1/xray`)
- `cargo test` (`crates/sf-compositor/`): exit **`0`** (**8/8 passed** in `7.68s`)
- `git diff --name-only apps/web/ services/instabox-agent/agent.py`: **`0` changes**

## Close-Out Summary (2026-12-21)

- All 5 delta specs verified distinct & non-empty, synced to `openspec/specs/` (`LEFTOVER_DELTA_HEADERS=0`), and archived to `openspec/changes/archive/2026-12-21-sf-w5-studio-ux-shadow-ai-split/`.
- `benchmarks/results-w5.json` verified valid JSON.
- `apps/web/` & `services/instabox-agent/agent.py`: **`0` diff**.
