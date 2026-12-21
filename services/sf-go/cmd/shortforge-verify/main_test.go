package main

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestEd25519ReceiptRoundTripAndTamperFail(t *testing.T) {
	sum := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	r, err := signReceipt(sum, "w1-test-key")
	if err != nil {
		t.Fatalf("signReceipt failed: %v", err)
	}
	if err := verifyReceipt(r); err != nil {
		t.Fatalf("expected valid receipt, got: %v", err)
	}
	r.ContentSHA256 = "f" + r.ContentSHA256[1:]
	if err := verifyReceipt(r); err == nil {
		t.Fatal("expected tampered receipt to fail Ed25519 verification")
	}
}

func TestVerifyMP4PhysicalGates(t *testing.T) {
	dir := t.TempDir()

	// (a) Moving 1080x1920 30fps H.264 + audible 48kHz AAC -> PASS
	good := filepath.Join(dir, "good.mp4")
	if out, err := exec.Command("ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
		"-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=30:duration=2",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest", good,
	).CombinedOutput(); err != nil {
		t.Fatalf("failed to generate good.mp4: %v: %s", err, string(out))
	}
	sum, err := verifyMP4(good)
	if err != nil {
		t.Fatalf("expected good.mp4 to PASS, got: %v", err)
	}
	r, err := signReceipt(sum, "w1-physical-test")
	if err != nil || verifyReceipt(r) != nil {
		t.Fatalf("expected valid Ed25519 receipt for good.mp4, err=%v", err)
	}

	// (b) Frozen 1-frame 1080x1920 MP4 -> FAIL FROZEN_VIDEO_DETECTED
	frozen := filepath.Join(dir, "frozen.mp4")
	if out, err := exec.Command("ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
		"-f", "lavfi", "-i", "color=c=blue:s=1080x1920:r=30:d=2",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest", frozen,
	).CombinedOutput(); err != nil {
		t.Fatalf("failed to generate frozen.mp4: %v: %s", err, string(out))
	}
	if _, err := verifyMP4(frozen); err == nil || !strings.Contains(err.Error(), "FROZEN_VIDEO_DETECTED") {
		t.Fatalf("expected FROZEN_VIDEO_DETECTED for frozen.mp4, got: %v", err)
	}

	// (c) Silent audio (anullsrc) 1080x1920 MP4 -> FAIL SILENT_AUDIO_DETECTED
	silent := filepath.Join(dir, "silent.mp4")
	if out, err := exec.Command("ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
		"-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=30:duration=2",
		"-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-ar", "48000", "-ac", "2", "-t", "2", silent,
	).CombinedOutput(); err != nil {
		t.Fatalf("failed to generate silent.mp4: %v: %s", err, string(out))
	}
	if _, err := verifyMP4(silent); err == nil || !strings.Contains(err.Error(), "SILENT_AUDIO_DETECTED") {
		t.Fatalf("expected SILENT_AUDIO_DETECTED for silent.mp4, got: %v", err)
	}
}
