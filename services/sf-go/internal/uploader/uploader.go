package uploader

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
)

const MaxUploadBytes int64 = 500 * 1024 * 1024 // 500 MB cap

// ValidatePublicURL blocks private, loopback, link-local, and metadata IPs (SSRF guard).
func ValidatePublicURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("SSRF_INVALID_URL: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("SSRF_FORBIDDEN_SCHEME: %s", u.Scheme)
	}
	host := u.Hostname()
	if host == "" {
		return errors.New("SSRF_EMPTY_HOST")
	}
	if strings.EqualFold(host, "localhost") {
		return errors.New("SSRF_BLOCKED_LOCALHOST")
	}
	if ip := net.ParseIP(host); ip != nil {
		return checkIP(ip)
	}
	ips, err := net.LookupIP(host)
	if err != nil {
		return fmt.Errorf("SSRF_DNS_FAILED: %w", err)
	}
	for _, ip := range ips {
		if err := checkIP(ip); err != nil {
			return err
		}
	}
	return nil
}

func checkIP(ip net.IP) error {
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
		return fmt.Errorf("SSRF_BLOCKED_IP: %s", ip.String())
	}
	if ip4 := ip.To4(); ip4 != nil && ip4[0] == 169 && ip4[1] == 254 {
		return fmt.Errorf("SSRF_BLOCKED_METADATA_IP: %s", ip.String())
	}
	return nil
}

// NewSSRFProtectedClient rejects private/loopback/metadata IPs on every 3xx redirect hop.
func NewSSRFProtectedClient() *http.Client {
	return &http.Client{
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("SSRF_TOO_MANY_REDIRECTS")
			}
			return ValidatePublicURL(req.URL.String())
		},
	}
}

// PreUploadProbe verifies H.264/HEVC 1080x1920 video and AAC audio presence before upload.
func PreUploadProbe(ctx context.Context, path string) error {
	out, err := exec.CommandContext(ctx, "ffprobe",
		"-v", "error", "-print_format", "json", "-show_streams", path,
	).Output()
	if err != nil {
		return fmt.Errorf("PREUPLOAD_FFPROBE_FAILED: %w", err)
	}
	var parsed struct {
		Streams []struct {
			CodecType string `json:"codec_type"`
			CodecName string `json:"codec_name"`
			Width     int    `json:"width"`
			Height    int    `json:"height"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return fmt.Errorf("PREUPLOAD_JSON_INVALID: %w", err)
	}
	hasVideo, hasAudio := false, false
	for _, s := range parsed.Streams {
		if s.CodecType == "video" && (s.CodecName == "h264" || s.CodecName == "hevc") && s.Width == 1080 && s.Height == 1920 {
			hasVideo = true
		}
		if s.CodecType == "audio" && s.CodecName == "aac" {
			hasAudio = true
		}
	}
	if !hasVideo || !hasAudio {
		return fmt.Errorf("PREUPLOAD_INVALID_STREAMS: hasVideo=%v hasAudio=%v", hasVideo, hasAudio)
	}
	return nil
}

// StreamPut uploads a local file via streaming HTTP PUT with in-flight SHA-256 and 500 MB cap.
func StreamPut(ctx context.Context, client *http.Client, presignedURL, filePath string) (sha256Hex string, size int64, err error) {
	info, err := os.Stat(filePath)
	if err != nil {
		return "", 0, err
	}
	if info.Size() > MaxUploadBytes {
		return "", 0, fmt.Errorf("UPLOAD_TOO_LARGE: %d exceeds %d", info.Size(), MaxUploadBytes)
	}
	f, err := os.Open(filePath)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()

	h := sha256.New()
	tr := io.TeeReader(io.LimitReader(f, MaxUploadBytes+1), h)
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, presignedURL, tr)
	if err != nil {
		return "", 0, err
	}
	req.ContentLength = info.Size()
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", 0, fmt.Errorf("UPLOAD_HTTP_ERROR: status %d", resp.StatusCode)
	}
	return hex.EncodeToString(h.Sum(nil)), info.Size(), nil
}
