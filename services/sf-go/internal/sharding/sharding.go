package sharding

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// EncodeTestShard renders a deterministic GOP-aligned 1080x1920 30fps H.264 + 48kHz stereo AAC shard.
func EncodeTestShard(ctx context.Context, outPath string, durationSec int, freqHz int) error {
	cmd := exec.CommandContext(ctx, "ffmpeg",
		"-y", "-hide_banner", "-loglevel", "error",
		"-f", "lavfi", "-i", fmt.Sprintf("testsrc2=size=1080x1920:rate=30:duration=%d", durationSec),
		"-f", "lavfi", "-i", fmt.Sprintf("sine=frequency=%d:sample_rate=48000:duration=%d", freqHz, durationSec),
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-maxrate", "4M", "-bufsize", "8M", "-pix_fmt", "yuv420p",
		"-g", "30", "-keyint_min", "30", "-sc_threshold", "0",
		"-r", "30", "-vsync", "cfr",
		"-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "128k",
		"-shortest",
		outPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("encode shard %s failed: %w: %s", outPath, err, string(out))
	}
	return nil
}

// Concat merges GOP-aligned shards losslessly with -c copy -movflags +faststart.
func Concat(ctx context.Context, shardPaths []string, outPath string) (elapsed time.Duration, err error) {
	listPath := filepath.Join(filepath.Dir(outPath), "concat_list.txt")
	var b strings.Builder
	for _, p := range shardPaths {
		abs, _ := filepath.Abs(p)
		abs = strings.ReplaceAll(abs, "\\", "/")
		fmt.Fprintf(&b, "file '%s'\n", abs)
	}
	if err := os.WriteFile(listPath, []byte(b.String()), 0o644); err != nil {
		return 0, err
	}
	start := time.Now()
	cmd := exec.CommandContext(ctx, "ffmpeg",
		"-y", "-hide_banner", "-loglevel", "error",
		"-f", "concat", "-safe", "0", "-i", listPath,
		"-c", "copy", "-movflags", "+faststart",
		outPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		return 0, fmt.Errorf("concat failed: %w: %s", err, string(out))
	}
	return time.Since(start), nil
}
