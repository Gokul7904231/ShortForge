# Wave 4 Proof Report: `sf-w4-rust-media-compiler-sub10s`

- **Branch / Worktree:** `feat/w4-rust-media-compiler-sub10s` @ `C:/dev/SF-w4-compiler` (cut from Wave 3 `df24bb3b`)
- **Date:** 2026-12-21
- **Toolchain:** `rustc 1.94.0` | `cargo 1.94.0` | `ffmpeg/ffprobe 8.1.2-full_build-www.gyan.dev`

## Verification Results

| Gate | Exit | Result |
| :--- | :---: | :--- |
| `cargo test -- --nocapture` (`crates/sf-compositor/`) | `0` | **8/8 tests passed** (`10.15s`) |
| `layout::tests` (valid + duplicate + overlap + overflow + contrast `<7.0`) | `0` | 5/5 PASS |
| `merkle::tests::deterministic_hash_profile_separation_and_dirty_plan` | `0` | PASS — profile separation (`nvenc_v1` vs `x264_fast_v1`), 1/6 dirty shard |
| `pipe::tests::zero_disk_rgba_pipe_produces_valid_mp4` | `0` | PASS — **`ZERO_DISK_PIPE_ENCODE_MS=9389`** (`x264_fast_v1`, 60 RGBA frames 1080x1920@30fps), **0 `.png` files**, `ffprobe` verified `h264,1080,1920` + `aac` |
| `engines::tests::quiz_gk_history_layouts_pass` | `0` | PASS (`Quiz`, `GK/Facts`, `History`) |
| `CGO_ENABLED=0 go test ./...` (`services/sf-go/`) | `0` | **17/17 tested packages passed** |
| `nvenc_v1` GPU encode | N/A | `NOT_PROVISIONED_LOCAL` (honest CPU `x264_fast_v1` tier measured above) |
| `apps/web/` & `services/instabox-agent/agent.py` | `0` | **0 diff** |

## Close-Out Verification (2026-12-21)

- **Cargo dependencies note:** `crates/sf-compositor/` uses zero-dependency pure Rust (`std` + built-in FIPS 180-4 SHA-256) so offline headless `cargo test` passes with zero crate downloads; optional `taffy`/`wgpu` integration can be added behind features when online.
- **Final checks:**
  - `cargo test -- --nocapture`: exit **`0`** (**8/8 passed**)
  - `CGO_ENABLED=0 go test ./...` (`services/sf-go/`): exit **`0`** (**17/17 tested packages passed**)
  - `crates/sf-compositor/target/` confirmed gitignored (`.gitignore:268`)
  - `apps/web/` & `services/instabox-agent/agent.py`: **`0` diff**
- **OpenSpec:** 5 distinct delta specs synced to `openspec/specs/` (`LEFTOVER_DELTA_HEADERS=0`) and archived to `openspec/changes/archive/2026-12-21-sf-w4-rust-media-compiler-sub10s/`.
