// Package shardenc renders a single GOP-aligned H.264 scene shard via FFmpeg.
//
// This package is imported by shortforge-worker (box2-8, box10-13) and tests.
// shortforge-server (box1) MUST NOT import it: box1 is controller-only and
// performs lossless sharding.Concat + fail-closed shortforge-verify (F07).
package shardenc

import (
	"context"
	"fmt"
	"os/exec"
	"strconv"
)

const (
	DefaultWidth  = 1080
	DefaultHeight = 1920
	DefaultFPS    = 30
)

// EncodeShard renders frames frames of deterministic testsrc2 video into outPath.
func EncodeShard(ctx context.Context, outPath string, frames, width, height, fps int) error {
	if frames < 1 {
		frames = 1
	}
	if width <= 0 {
		width = DefaultWidth
	}
	if height <= 0 {
		height = DefaultHeight
	}
	if fps <= 0 {
		fps = DefaultFPS
	}
	dur := float64(frames) / float64(fps)
	cmd := exec.CommandContext(ctx, "ffmpeg",
		"-y", "-hide_banner", "-loglevel", "error",
		"-f", "lavfi", "-i", fmt.Sprintf("testsrc2=size=%dx%d:rate=%d:duration=%.4f", width, height, fps, dur),
		"-an",
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-maxrate", "4M", "-bufsize", "8M", "-pix_fmt", "yuv420p",
		"-g", "30", "-keyint_min", "30", "-sc_threshold", "0",
		"-r", strconv.Itoa(fps), "-vsync", "cfr",
		"-frames:v", strconv.Itoa(frames),
		outPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("RENDER_SHARD_ENCODE_FAILED: %w: %s", err, string(out))
	}
	return nil
}
