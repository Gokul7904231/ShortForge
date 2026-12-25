// Package shardenc renders a single GOP-aligned H.264 scene shard via FFmpeg.
//
// This package is imported by shortforge-worker (box2-8, box10-13) and tests.
// shortforge-server (box1) MUST NOT import it: box1 is controller-only and
// performs lossless sharding.Concat + fail-closed shortforge-verify (F07).
package shardenc

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

const (
	DefaultWidth  = 1080
	DefaultHeight = 1920
	DefaultFPS    = 30
)

// ErrVisualSourceMissing is returned when a shard has no readable visual input.
const ErrVisualSourceMissing = "RENDER_VISUAL_SOURCE_MISSING"

// EncodeImageShard renders frames frames from a real image file (PNG/JPG/WebP)
// into a GOP-aligned 1080x1920 H.264 shard at outPath.
// Fails closed with RENDER_VISUAL_SOURCE_MISSING if imagePath is empty, missing,
// or empty on disk.
func EncodeImageShard(ctx context.Context, imagePath, outPath string, frames, width, height, fps int) error {
	imagePath = strings.TrimSpace(imagePath)
	if imagePath == "" {
		return fmt.Errorf("%s: empty image path", ErrVisualSourceMissing)
	}
	st, err := os.Stat(imagePath)
	if err != nil || st.IsDir() || st.Size() == 0 {
		return fmt.Errorf("%s: unreadable image %q: %v", ErrVisualSourceMissing, imagePath, err)
	}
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
	// Subtle Ken Burns zoom-in so real image shards have smooth motion and pass F07 frozen-video checks.
	vf := fmt.Sprintf("scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,zoompan=z='min(zoom+0.0015,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=%dx%d:fps=%d,setsar=1", width*2, height*2, width*2, height*2, width, height, fps)
	cmd := exec.CommandContext(ctx, "ffmpeg",
		"-y", "-hide_banner", "-loglevel", "error",
		"-loop", "1", "-framerate", strconv.Itoa(fps), "-i", imagePath,
		"-vf", vf,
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
