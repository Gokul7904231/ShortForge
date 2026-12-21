package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const emptySHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

var meanVolumeRe = regexp.MustCompile(`mean_volume:\s*(-?[0-9]+(?:\.[0-9]+)?|-inf)\s*dB`)

type Receipt struct {
	ContentSHA256    string `json:"content_sha256"`
	Ed25519Signature string `json:"ed25519_signature"`
	PublicKeyHex     string `json:"public_key_hex"`
	KeyID            string `json:"key_id"`
	Passed           bool   `json:"passed"`
	VerifiedAtUnixMs int64  `json:"verified_at_unix_ms"`
}

func sha256File(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	sum := hex.EncodeToString(h.Sum(nil))
	if sum == emptySHA256 {
		return "", errors.New("EMPTY_ARTIFACT_SHA256")
	}
	return sum, nil
}

func extractFrameDigest(path string, sec float64) (string, error) {
	out, err := exec.Command("ffmpeg",
		"-v", "error", "-ss", fmt.Sprintf("%.2f", sec), "-i", path,
		"-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-",
	).Output()
	if err != nil || len(out) == 0 {
		return "", fmt.Errorf("frame extract at %.2fs failed: %w", sec, err)
	}
	sum := sha256.Sum256(out)
	return hex.EncodeToString(sum[:]), nil
}

func checkTemporalMotion(path string, dur float64) error {
	if dur < 0.8 {
		return nil
	}
	t1 := 0.1
	t2 := dur * 0.5
	if t2 <= t1 {
		t2 = dur - 0.1
	}
	d1, err := extractFrameDigest(path, t1)
	if err != nil {
		return err
	}
	d2, err := extractFrameDigest(path, t2)
	if err != nil {
		return err
	}
	if d1 == d2 {
		return errors.New("FROZEN_VIDEO_DETECTED: identical frame digests across timestamps")
	}
	return nil
}

func checkAudioNotSilent(path string) error {
	out, err := exec.Command("ffmpeg",
		"-hide_banner", "-i", path, "-af", "volumedetect", "-f", "null", "-",
	).CombinedOutput()
	if err != nil && len(out) == 0 {
		return fmt.Errorf("volumedetect failed: %w", err)
	}
	m := meanVolumeRe.FindSubmatch(out)
	if m == nil {
		return errors.New("AUDIO_VOLUME_UNREADABLE")
	}
	val := string(bytes.TrimSpace(m[1]))
	if val == "-inf" {
		return errors.New("SILENT_AUDIO_DETECTED: mean_volume=-inf dB")
	}
	db, err := strconv.ParseFloat(val, 64)
	if err != nil {
		return fmt.Errorf("invalid mean_volume %q: %w", val, err)
	}
	if db < -60.0 {
		return fmt.Errorf("SILENT_AUDIO_DETECTED: mean_volume=%.1f dB < -60.0 dB", db)
	}
	return nil
}

func verifyMP4(path string) (string, error) {
	sum, err := sha256File(path)
	if err != nil {
		return "", err
	}
	raw, err := exec.Command("ffprobe", "-v", "error", "-print_format", "json", "-show_streams", path).Output()
	if err != nil {
		return "", fmt.Errorf("ffprobe failed: %w", err)
	}
	var probe struct {
		Streams []struct {
			CodecType string `json:"codec_type"`
			CodecName string `json:"codec_name"`
			Width     int    `json:"width"`
			Height    int    `json:"height"`
			Duration  string `json:"duration"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(raw, &probe); err != nil {
		return "", err
	}
	var hasV, hasA bool
	var vDur, aDur float64
	for _, s := range probe.Streams {
		d, _ := strconv.ParseFloat(s.Duration, 64)
		if s.CodecType == "video" && (s.CodecName == "h264" || s.CodecName == "hevc") && s.Width == 1080 && s.Height == 1920 {
			hasV = true
			vDur = d
		}
		if s.CodecType == "audio" && s.CodecName == "aac" {
			hasA = true
			aDur = d
		}
	}
	if !hasV || !hasA {
		return "", fmt.Errorf("invalid streams: hasV=%v hasA=%v", hasV, hasA)
	}
	if math.Abs(vDur-aDur)*1000 >= 30.0 {
		return "", fmt.Errorf("av sync drift %.1fms >= 30ms", math.Abs(vDur-aDur)*1000)
	}
	if out, err := exec.Command("ffmpeg", "-v", "error", "-i", path, "-f", "null", "-").CombinedOutput(); err != nil {
		return "", fmt.Errorf("decode smoke failed: %w: %s", err, string(out))
	}
	if err := checkTemporalMotion(path, vDur); err != nil {
		return "", err
	}
	if err := checkAudioNotSilent(path); err != nil {
		return "", err
	}
	return sum, nil
}

func signReceipt(contentSHA, keyID string) (Receipt, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return Receipt{}, err
	}
	sig := ed25519.Sign(priv, []byte(contentSHA))
	return Receipt{
		ContentSHA256:    contentSHA,
		Ed25519Signature: hex.EncodeToString(sig),
		PublicKeyHex:     hex.EncodeToString(pub),
		KeyID:            keyID,
		Passed:           true,
		VerifiedAtUnixMs: time.Now().UnixMilli(),
	}, nil
}

func verifyReceipt(r Receipt) error {
	pub, err := hex.DecodeString(r.PublicKeyHex)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return errors.New("INVALID_PUBLIC_KEY")
	}
	sig, err := hex.DecodeString(r.Ed25519Signature)
	if err != nil || len(sig) != ed25519.SignatureSize {
		return errors.New("INVALID_SIGNATURE")
	}
	if !ed25519.Verify(ed25519.PublicKey(pub), []byte(r.ContentSHA256), sig) {
		return errors.New("ED25519_VERIFICATION_FAILED")
	}
	return nil
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: shortforge-verify <verify|sign|verify-receipt> [flags]")
		os.Exit(2)
	}
	cmd := os.Args[1]
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	file := fs.String("file", "", "path to MP4 or receipt JSON")
	keyID := fs.String("key-id", "w1-ephemeral", "signing key id")
	_ = fs.Parse(os.Args[2:])

	switch cmd {
	case "verify":
		sum, err := verifyMP4(*file)
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("PASS sha256=" + sum)
	case "sign":
		sum, err := sha256File(*file)
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		r, err := signReceipt(sum, *keyID)
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		enc, _ := json.MarshalIndent(r, "", "  ")
		fmt.Println(string(enc))
	case "verify-receipt":
		raw, err := os.ReadFile(*file)
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		var r Receipt
		if err := json.Unmarshal(raw, &r); err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		if err := verifyReceipt(r); err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("RECEIPT_OK key_id=" + strings.TrimSpace(r.KeyID))
	default:
		fmt.Fprintln(os.Stderr, "unknown command:", cmd)
		os.Exit(2)
	}
}
