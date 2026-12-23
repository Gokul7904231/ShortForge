# W6 Shift-Relay Proof (sf-w6-intent-woken-shift-relay)

Observed verification outputs for Wave 6 implementation.

## 1. Web unit tests (Vitest)

Command:
```
cd apps/web
node node_modules/vitest/vitest.mjs run tests/wave6-shift-relay.test.ts tests/wake-client.test.ts --config vitest.config.ts
```
Observed:
```
 ✓ tests/wake-client.test.ts > InstaBox 2-Tier Wake Client > stops immediately on /wake 202 without calling /resume or /start
 ✓ tests/wake-client.test.ts > InstaBox 2-Tier Wake Client > falls through /wake -> /resume -> /start on paused/stopped HTTP 409/422
 ✓ tests/wake-client.test.ts > InstaBox 2-Tier Wake Client > overrides default INSTABOX_API_KEY using INSTABOX_MACHINE_KEYS
 ✓ tests/wake-client.test.ts > InstaBox 2-Tier Wake Client > unconditionally rejects box9 and never issues a fetch
 ✓ tests/wake-client.test.ts > InstaBox 2-Tier Wake Client > wakeFleetCascade executes Tier 1 -> Tier 2 -> Tier 3 in order
 ✓ tests/wave6-shift-relay.test.ts > hard-blocks box9 at the lowest layer across every wake tier and cohort selection
 ✓ tests/wave6-shift-relay.test.ts > falls back cleanly across all 3 tiers when box1 is unreachable
 ✓ tests/wave6-shift-relay.test.ts > wakes min(ceil(shards / 3), 6) freshest workers — 2 workers for 1 Short, not all 11
 ✓ tests/wave6-shift-relay.test.ts > 7h 15m shift-rotation wakes a rested replacement and marks the aging node DRAINING
 ✓ tests/wave6-shift-relay.test.ts > enforces a 45s per-cohort pre-warm cooldown
 Test Files  2 passed (2)
      Tests  10 passed (10)
```

## 2. Go vet / test (services/sf-go)

```
CGO_ENABLED=0 go vet ./...        -> exit 0
CGO_ENABLED=0 go test -v ./...    -> exit 0
```

Key new tests:
```
--- PASS: TestShardClaimUploadAndBox9Rejection (0.45s)
--- PASS: TestShardUploadShaMismatchFailsClosed (0.29s)
--- PASS: TestServerDoesNotEncodeShardsLocally (1.02s)
--- PASS: TestRenderFailClosedWhenVerifierFails (1.56s)
--- PASS: TestRenderCompletesWithRealVerifyAndMerkleCache (7.46s)
--- PASS: TestShouldSelfDrainAfter5m (0.00s)
--- PASS: TestClaimShardAndUploadRoundTrip (0.00s)
--- PASS: TestRenderShardWithFFmpeg (1.46s)
--- PASS: TestWorkerLoopSelfDrainsWhenIdle (0.10s)
```

## 3. Rust (crates/sf-compositor)

```
cargo test -> exit 0
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

## 4. Typechecks (apps/web)

```
npm --prefix apps/web run factoryos:typecheck -> exit 0
npm --prefix apps/web run typecheck           -> exit 0
```

## 5. Linux amd64 static binaries (services/sf-go/dist-linux)

```
shortforge-server-linux-amd64  11391030 bytes
shortforge-worker-linux-amd64  10108096 bytes
shortforge-verify-linux-amd64   5151754 bytes
```
All > 1 MB (real cross-compiled binaries, not placeholders).

## 6. Guardrail files (0 diff)

```
git diff --stat -- apps/web/vercel.json apps/web/app/landing apps/web/app/login services/instabox-agent/agent.py
(empty)
git status --short -- apps/web/vercel.json apps/web/app/landing apps/web/app/login services/instabox-agent/agent.py
(empty)
```
`quiz.universal.glass.v1` is a template identifier (no tracked asset file changed).
