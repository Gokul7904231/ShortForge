package shardenc

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestEncodeImageShardWithLayersFailClosed(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "out.mp4")

	// Missing visual
	if err := EncodeImageShardWithLayers(context.Background(), LayerOptions{Frames: 5}, out); err == nil || !strings.Contains(err.Error(), ErrVisualSourceMissing) {
		t.Fatalf("expected %s, got %v", ErrVisualSourceMissing, err)
	}

	// Create valid fixture image
	img := filepath.Join(dir, "bg.png")
	if outImg, err := exec.Command("ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "gradients=s=160x120:c0=0x0f172a:c1=0x38bdf8", "-frames:v", "1", img).CombinedOutput(); err != nil {
		t.Skipf("ffmpeg unavailable: %v: %s", err, string(outImg))
	}

	// Missing overlay
	if err := EncodeImageShardWithLayers(context.Background(), LayerOptions{ImagePath: img, OverlayPath: filepath.Join(dir, "missing.png"), Frames: 5}, out); err == nil || !strings.Contains(err.Error(), ErrOverlayMissing) {
		t.Fatalf("expected %s, got %v", ErrOverlayMissing, err)
	}

	// Invalid .ass (missing PlayResX/PlayResY/Dialogue)
	badAss := filepath.Join(dir, "bad.ass")
	_ = os.WriteFile(badAss, []byte("[Script Info]\nTitle: Bad\n"), 0o644)
	if err := EncodeImageShardWithLayers(context.Background(), LayerOptions{ImagePath: img, CaptionsAssPath: badAss, Frames: 5}, out); err == nil || !strings.Contains(err.Error(), ErrCaptionsInvalid) {
		t.Fatalf("expected %s, got %v", ErrCaptionsInvalid, err)
	}

	// Valid fast crop-pan encode
	if err := EncodeImageShardWithLayers(context.Background(), LayerOptions{ImagePath: img, Frames: 10, Width: 160, Height: 284, FPS: 30}, out); err != nil {
		t.Fatalf("EncodeImageShardWithLayers failed: %v", err)
	}
	if st, err := os.Stat(out); err != nil || st.Size() == 0 {
		t.Fatalf("expected non-empty mp4, got %v", err)
	}
}
