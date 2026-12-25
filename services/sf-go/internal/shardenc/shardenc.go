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
	"path/filepath"
	"strconv"
	"strings"
)

const (
	DefaultWidth    = 1080
	DefaultHeight   = 1920
	DefaultFPS      = 30
	DefaultFontsDir = "/data/shortforge-go/fonts"
)

// ErrVisualSourceMissing is returned when a shard has no readable visual input.
const ErrVisualSourceMissing = "RENDER_VISUAL_SOURCE_MISSING"

// ErrOverlayMissing is returned when a referenced overlay PNG is missing or empty.
const ErrOverlayMissing = "RENDER_OVERLAY_MISSING"

// ErrCaptionsInvalid is returned when a referenced .ass file is missing or invalid.
const ErrCaptionsInvalid = "RENDER_CAPTIONS_MISSING"

// LayerOptions configures the 4-layer deterministic compositor:
//   - Layer 1: Background photo with fast animated crop pan/drift (no slow zoompan)
//   - Layer 2: Mandatory contrast scrim for mobile-safe readability
//   - Layer 3: Optional 1080x1920 transparent RGBA UI card overlay PNG
//   - Layer 4: Optional libass karaoke captions (.ass) with bundled fontsdir
type LayerOptions struct {
	ImagePath       string
	OverlayPath     string
	CaptionsAssPath string
	FontsDir        string
	Frames          int
	Width           int
	Height          int
	FPS             int
}

func validateAssFile(path string) error {
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return fmt.Errorf("%s: unreadable .ass file %q: %v", ErrCaptionsInvalid, path, err)
	}
	text := string(data)
	if !strings.Contains(text, "PlayResX: 1080") || !strings.Contains(text, "PlayResY: 1920") {
		return fmt.Errorf("%s: .ass missing PlayResX: 1080 / PlayResY: 1920", ErrCaptionsInvalid)
	}
	if !strings.Contains(text, "Dialogue:") {
		return fmt.Errorf("%s: .ass contains zero Dialogue events", ErrCaptionsInvalid)
	}
	return nil
}

func escapeFFmpegFilterPath(p string) string {
	s := filepath.ToSlash(p)
	s = strings.ReplaceAll(s, ":", `\:`)
	s = strings.ReplaceAll(s, "'", `\'`)
	return s
}

// EncodeImageShard renders frames from a real image file (backwards-compatible wrapper).
func EncodeImageShard(ctx context.Context, imagePath, outPath string, frames, width, height, fps int) error {
	return EncodeImageShardWithLayers(ctx, LayerOptions{
		ImagePath: imagePath,
		Frames:    frames,
		Width:     width,
		Height:    height,
		FPS:       fps,
	}, outPath)
}

// EncodeImageShardWithLayers runs the fast 4-layer FFmpeg compositor and outputs
// a GOP-aligned H.264 shard matching ShortForge's deterministic concat headers.
func EncodeImageShardWithLayers(ctx context.Context, opts LayerOptions, outPath string) error {
	imgPath := strings.TrimSpace(opts.ImagePath)
	if imgPath == "" {
		return fmt.Errorf("%s: empty image path", ErrVisualSourceMissing)
	}
	if st, err := os.Stat(imgPath); err != nil || st.IsDir() || st.Size() == 0 {
		return fmt.Errorf("%s: unreadable image %q: %v", ErrVisualSourceMissing, imgPath, err)
	}
	overlayPath := strings.TrimSpace(opts.OverlayPath)
	if overlayPath != "" {
		if st, err := os.Stat(overlayPath); err != nil || st.IsDir() || st.Size() == 0 {
			return fmt.Errorf("%s: unreadable overlay %q: %v", ErrOverlayMissing, overlayPath, err)
		}
	}
	assPath := strings.TrimSpace(opts.CaptionsAssPath)
	if assPath != "" {
		if err := validateAssFile(assPath); err != nil {
			return err
		}
	}

	frames := opts.Frames
	if frames < 1 {
		frames = 1
	}
	width := opts.Width
	if width <= 0 {
		width = DefaultWidth
	}
	height := opts.Height
	if height <= 0 {
		height = DefaultHeight
	}
	fps := opts.FPS
	if fps <= 0 {
		fps = DefaultFPS
	}
	fontsDir := strings.TrimSpace(opts.FontsDir)
	if fontsDir == "" {
		fontsDir = DefaultFontsDir
	}

	// Layer 1: Fast animated crop pan/drift (10% headroom, 5-10x faster than zoompan).
	panW := (width * 11) / 10
	panH := (height * 11) / 10
	if panW%2 != 0 {
		panW++
	}
	if panH%2 != 0 {
		panH++
	}
	bgChain := fmt.Sprintf(
		"[0:v]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d:x='(iw-%d)*(0.5+0.45*sin(t*0.35))':y='(ih-%d)*(0.5+0.45*cos(t*0.25))',setsar=1",
		panW, panH, width, height, width, height,
	)

	// Layer 2: Mandatory dark top/bottom contrast scrim so white typography always reads cleanly.
	topScrimH := (height * 28) / 100
	botScrimY := (height * 62) / 100
	botScrimH := height - botScrimY
	scrim := fmt.Sprintf(",drawbox=x=0:y=0:w=%d:h=%d:color=0x060a14@0.48:t=fill,drawbox=x=0:y=%d:w=%d:h=%d:color=0x060a14@0.56:t=fill",
		width, topScrimH, botScrimY, width, botScrimH,
	)

	args := []string{
		"-y", "-hide_banner", "-loglevel", "error",
		"-loop", "1", "-framerate", strconv.Itoa(fps), "-i", imgPath,
	}

	var filterParts []string
	curLabel := "base"
	filterParts = append(filterParts, bgChain+scrim+"["+curLabel+"]")

	// Layer 3: Transparent 1080x1920 RGBA UI card PNG overlay.
	if overlayPath != "" {
		args = append(args, "-i", overlayPath)
		nextLabel := "comp"
		filterParts = append(filterParts, fmt.Sprintf("[%s][1:v]overlay=0:0:format=auto[%s]", curLabel, nextLabel))
		curLabel = nextLabel
	}

	// Layer 4: Burned karaoke captions via libass with bundled fontsdir.
	if assPath != "" {
		nextLabel := "sub"
		escapedAss := escapeFFmpegFilterPath(assPath)
		escapedFonts := escapeFFmpegFilterPath(fontsDir)
		filterParts = append(filterParts, fmt.Sprintf("[%s]ass='%s':fontsdir='%s'[%s]", curLabel, escapedAss, escapedFonts, nextLabel))
		curLabel = nextLabel
	}

	filterParts = append(filterParts, fmt.Sprintf("[%s]format=yuv420p[vout]", curLabel))
	args = append(args,
		"-filter_complex", strings.Join(filterParts, ";"),
		"-map", "[vout]",
		"-an",
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-maxrate", "4M", "-bufsize", "8M", "-pix_fmt", "yuv420p",
		"-g", "30", "-keyint_min", "30", "-sc_threshold", "0",
		"-r", strconv.Itoa(fps), "-vsync", "cfr",
		"-frames:v", strconv.Itoa(frames),
		outPath,
	)

	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("RENDER_SHARD_ENCODE_FAILED: %w: %s", err, string(out))
	}
	return nil
}
