# ShortForge Wave 5 Reproducible Benchmarks

All numbers in `results-w5.json` were measured locally on Windows (`go 1.27.5`, `rustc 1.94.0`, `ffmpeg 8.1.2`). `nvenc_v1` is recorded honestly as `NOT_PROVISIONED_LOCAL`.

## Reproduce

```powershell
# Go suites (6-shard concat, WFQ burst, 50k-edge graph, proctree kill)
Set-Location services/sf-go
$env:CGO_ENABLED = "0"
go test -v ./internal/sharding ./internal/router ./internal/graph ./internal/proctree

# Rust zero-disk RGBA pipe & 1-of-6 Merkle dirty diff
Set-Location ../../crates/sf-compositor
cargo test -- --nocapture
```
