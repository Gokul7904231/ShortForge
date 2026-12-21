# Wave 1 Proof Report: `sf-w1-proto-contracts-go-worker`

- **Branch / Worktree:** `feat/w1-proto-contracts-go-worker` @ `C:/dev/SF-w1-go-worker` (cut from Wave 0 `aa21ad2e`)
- **Date:** 2026-12-21
- **Toolchain:** `go 1.27.5 windows/amd64` | `buf 1.76.0` | `ffmpeg/ffprobe 8.1.2-full_build-www.gyan.dev` | `gcc` absent (`RACE_SKIPPED_NO_GCC`)

## Results

| Gate | Command / Check | Exit | Result |
| :--- | :--- | :---: | :--- |
| **T1.1 / T1.2** | `buf lint` | `0` | Clean (`proto/shortforge/v1/{common,fleet,render,verification,healing}.proto`) |
| **T1.2** | `buf generate` | `0` | Generated `gen/go/` (+ ConnectRPC), `gen/ts/`, `gen/py/` |
| **T2–T4** | `CGO_ENABLED=0 go vet ./...` | `0` | Clean |
| **T2.4** | `TestKillTreeNoOrphans` | `0` | PASS (`1.52s`) — child+grandchild killed cleanly |
| **T2.5** | `TestValidatePublicURLBlocksPrivate` / `TestSSRFClientBlocksRedirectToLoopback` / `TestStreamPutComputesSHA256` | `0` | PASS |
| **T3.1** | `TestSixShardParallelConcat` (FFmpeg 8.1.2) | `0` | PASS (`2.24s`) — **6-shard lossless concat `374ms`**, `video=12.000s`, `audio=12.021s`, **`drift=21.3ms`** (`<30ms`) |
| **T4.1** | `TestEd25519ReceiptRoundTripAndTamperFail` | `0` | PASS — detached `crypto/ed25519` verified & tamper rejected |
| **T5.1** | `go test -race ./...` | N/A | `RACE_SKIPPED_NO_GCC` |

## Static `CGO_ENABLED=0` Binary Sizes

| Binary | Size (MB) |
| :--- | ---: |
| `services/sf-go/bin/shortforge-worker-linux-amd64` | `1.97` |
| `services/sf-go/bin/shortforge-worker.exe` | `2.06` |
| `services/sf-go/bin/shortforge-verify-linux-amd64` | `3.01` |
| `services/sf-go/bin/shortforge-verify.exe` | `3.11` |

## Untouched Guardrail Verification

- `apps/web/` and `services/instabox-agent/agent.py`: **0 diff**.

## Close-Out Physical Verifier & Lease/Allowlist Tests (2026-12-21)

- `CGO_ENABLED=0 go vet ./...`: **exit `0`**
- `CGO_ENABLED=0 go test -v ./...`: **exit `0` (`9/9` tests passed across 6 packages)**
  - `TestVerifyMP4PhysicalGates` (`4.29s`): PASS — moving `good.mp4` passed + valid Ed25519 receipt; `frozen.mp4` failed `FROZEN_VIDEO_DETECTED`; `silent.mp4` (`anullsrc`) failed `SILENT_AUDIO_DETECTED`.
  - `TestEd25519ReceiptRoundTripAndTamperFail`: PASS
  - `TestInstaBoxAllowlistAndSecretRejection`: PASS (`box2–8`, `box10–13` allowed; `box1`, `box9`, placeholder secrets rejected)
  - `TestMonotonicFencingEpochAndDrain`: PASS (equal/lower epoch rejected, revoke cancels active context, `DRAINING` blocks new acquires)
  - `TestKillTreeNoOrphans`: PASS (`1.52s`)
  - `TestSixShardParallelConcat`: PASS (`2.24s`, concat `374ms`, `drift=21.3ms`)
  - `TestValidatePublicURLBlocksPrivate`, `TestSSRFClientBlocksRedirectToLoopback`, `TestStreamPutComputesSHA256`: PASS
- Compiled binaries (`services/sf-go/bin/`) added to `.gitignore`.
- OpenSpec synced to `openspec/specs/` (`LEFTOVER_DELTA_HEADERS=0`) and archived to `openspec/changes/archive/2026-12-21-sf-w1-proto-contracts-go-worker/`.
