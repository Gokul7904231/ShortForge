package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/shortforge/sf-go/internal/shardenc"
	"github.com/shortforge/sf-go/internal/traceutil"
)

// IdleSelfDrain is the idle window after which a worker with 0 queued shards
// self-drains cleanly.
const IdleSelfDrain = 5 * time.Minute

const defaultShardPollInterval = 1 * time.Second

// ShardAssignment mirrors shortforge-server's claim payload.
type ShardAssignment struct {
	ShardID         string  `json:"shardId"`
	JobID           string  `json:"jobId"`
	SceneIndex      int     `json:"sceneIndex"`
	Frames          int     `json:"frames"`
	Width           int     `json:"width"`
	Height          int     `json:"height"`
	FPS             int     `json:"fps"`
	DurationSeconds float64 `json:"durationSeconds"`
	VisualURL       string  `json:"visualUrl,omitempty"`
	OverlayURL      string  `json:"overlayUrl,omitempty"`
	CaptionsAssURL  string  `json:"captionsAssUrl,omitempty"`
	TraceParent     string  `json:"traceParent,omitempty"`
}

func shardClaimEndpoint(baseURL string) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		return ""
	}
	return base + "/api/v1/shards/claim"
}

func shardUploadEndpoint(baseURL, shardID string) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		return ""
	}
	return base + "/api/v1/shards/" + url.PathEscape(shardID) + "/upload"
}

// claimShard asks the controller for one dirty shard. Returns (nil, false, nil)
// when the queue is empty.
func claimShard(ctx context.Context, baseURL, token, workerID string) (*ShardAssignment, bool, error) {
	raw, err := json.Marshal(map[string]string{"workerId": workerID})
	if err != nil {
		return nil, false, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, shardClaimEndpoint(baseURL), bytes.NewReader(raw))
	if err != nil {
		return nil, false, err
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, false, fmt.Errorf("shard claim rejected: HTTP %d", resp.StatusCode)
	}
	var body struct {
		Claimed bool             `json:"claimed"`
		Shard   *ShardAssignment `json:"shard"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil {
		return nil, false, err
	}
	if !body.Claimed || body.Shard == nil {
		return nil, false, nil
	}
	return body.Shard, true, nil
}

// uploadShard streams rendered shard bytes + SHA-256 back to box1.
func uploadShard(ctx context.Context, baseURL, token, workerID, shardID string, data []byte, sha string) error {
	return uploadShardWithTrace(ctx, baseURL, token, workerID, shardID, data, sha, "", 0)
}

func uploadShardWithTrace(ctx context.Context, baseURL, token, workerID, shardID string, data []byte, sha, traceParent string, encodeMs int64) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, shardUploadEndpoint(baseURL, shardID), bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "video/mp4")
	req.Header.Set("X-Worker-Id", workerID)
	req.Header.Set("X-SF-Worker-Id", workerID)
	req.Header.Set("X-Shard-SHA256", sha)
	if encodeMs > 0 {
		req.Header.Set("X-SF-Encode-Ms", strconv.FormatInt(encodeMs, 10))
	}
	if strings.TrimSpace(traceParent) != "" {
		req.Header.Set(traceutil.HeaderName, strings.TrimSpace(traceParent))
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	client := &http.Client{Timeout: 120 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("shard upload rejected: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// downloadVisual fetches a scene's real visual asset to a temp file in dir.
func downloadVisual(ctx context.Context, rawURL, baseURL, token, dir, shardID string) (string, error) {
	u := strings.TrimSpace(rawURL)
	if u == "" {
		return "", fmt.Errorf("%s: shard %s has empty visualUrl", shardenc.ErrVisualSourceMissing, shardID)
	}
	target := u
	isController := false
	if strings.HasPrefix(u, "/") {
		target = strings.TrimRight(strings.TrimSpace(baseURL), "/") + u
		isController = true
	} else if base := strings.TrimRight(strings.TrimSpace(baseURL), "/"); base != "" && strings.HasPrefix(u, base+"/") {
		isController = true
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return "", fmt.Errorf("%s: invalid visualUrl %q: %w", shardenc.ErrVisualSourceMissing, u, err)
	}
	// Wikimedia Commons returns HTTP 403 to Go's default User-Agent.
	req.Header.Set("User-Agent", "ShortForge-Worker/1.0 (+https://shortforge.gokul.software)")
	if isController && token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("%s: download failed for %q: %w", shardenc.ErrVisualSourceMissing, u, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("%s: HTTP %d fetching %q", shardenc.ErrVisualSourceMissing, resp.StatusCode, u)
	}
	ext := filepath.Ext(u)
	if ext == "" || len(ext) > 6 {
		ext = ".png"
	}
	if idx := strings.IndexByte(ext, '?'); idx >= 0 {
		ext = ext[:idx]
	}
	imgPath := filepath.Join(dir, shardID+".visual"+ext)
	f, err := os.Create(imgPath)
	if err != nil {
		return "", err
	}
	n, copyErr := io.Copy(f, io.LimitReader(resp.Body, 50<<20))
	closeErr := f.Close()
	if copyErr != nil || closeErr != nil || n == 0 {
		_ = os.Remove(imgPath)
		return "", fmt.Errorf("%s: empty or failed write for %q", shardenc.ErrVisualSourceMissing, u)
	}
	return imgPath, nil
}

// renderShard encodes one dirty scene shard with FFmpeg on the worker node.
func renderShard(ctx context.Context, a *ShardAssignment, baseURL, token, dir string) (string, error) {
	if a == nil {
		return "", fmt.Errorf("nil shard assignment")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	imgPath, err := downloadVisual(ctx, a.VisualURL, baseURL, token, dir, a.ShardID)
	if err != nil {
		return "", err
	}
	defer os.Remove(imgPath)

	var overlayPath string
	if strings.TrimSpace(a.OverlayURL) != "" {
		overlayPath, err = downloadVisual(ctx, a.OverlayURL, baseURL, token, dir, a.ShardID+".overlay")
		if err != nil {
			return "", fmt.Errorf("%s: %w", shardenc.ErrOverlayMissing, err)
		}
		defer os.Remove(overlayPath)
	}

	var assPath string
	if strings.TrimSpace(a.CaptionsAssURL) != "" {
		assPath, err = downloadVisual(ctx, a.CaptionsAssURL, baseURL, token, dir, a.ShardID+".captions")
		if err != nil {
			return "", fmt.Errorf("%s: %w", shardenc.ErrCaptionsInvalid, err)
		}
		defer os.Remove(assPath)
	}

	out := filepath.Join(dir, a.ShardID+".mp4")
	if err := shardenc.EncodeImageShardWithLayers(ctx, shardenc.LayerOptions{
		ImagePath:       imgPath,
		OverlayPath:     overlayPath,
		CaptionsAssPath: assPath,
		Frames:          a.Frames,
		Width:           a.Width,
		Height:          a.Height,
		FPS:             a.FPS,
	}, out); err != nil {
		return "", err
	}
	return out, nil
}

// shouldSelfDrainAt reports whether an idle worker with 0 queued shards should
// self-drain after idle.
func shouldSelfDrainAt(lastWork, now time.Time, idle time.Duration) bool {
	if idle <= 0 {
		idle = IdleSelfDrain
	}
	return now.Sub(lastWork) >= idle
}

func shouldSelfDrain(lastWork, now time.Time) bool {
	return shouldSelfDrainAt(lastWork, now, IdleSelfDrain)
}

type workerLoopConfig struct {
	BaseURL      string
	Token        string
	WorkerID     string
	WorkDir      string
	PollInterval time.Duration
	IdleTimeout  time.Duration
	OnShard      func(a *ShardAssignment, sha string)
}

// runWorkerLoop claims dirty shards, renders them with FFmpeg, uploads the
// bytes + SHA-256 back to box1, and self-drains after IdleTimeout with 0 work.
func runWorkerLoop(ctx context.Context, cfg workerLoopConfig) error {
	poll := cfg.PollInterval
	if poll <= 0 {
		poll = defaultShardPollInterval
	}
	idle := cfg.IdleTimeout
	if idle <= 0 {
		idle = IdleSelfDrain
	}
	workDir := cfg.WorkDir
	if workDir == "" {
		workDir = os.TempDir()
	}
	lastWork := time.Now()
	for {
		select {
		case <-ctx.Done():
			return nil
		default:
		}

		a, claimed, err := claimShard(ctx, cfg.BaseURL, cfg.Token, cfg.WorkerID)
		if err != nil {
			log.Printf("shortforge-worker shard claim failed: %v", err)
		}
		if claimed && a != nil {
			renderStart := time.Now()
			out, err := renderShard(ctx, a, cfg.BaseURL, cfg.Token, workDir)
			encodeMs := time.Since(renderStart).Milliseconds()
			if err != nil {
				return fmt.Errorf("shard %s render failed: %w", a.ShardID, err)
			}
			data, err := os.ReadFile(out)
			if err != nil {
				return fmt.Errorf("shard %s read failed: %w", a.ShardID, err)
			}
			sha := sha256Hex(data)
			uploadStart := time.Now()
			if err := uploadShardWithTrace(ctx, cfg.BaseURL, cfg.Token, cfg.WorkerID, a.ShardID, data, sha, a.TraceParent, encodeMs); err != nil {
				return fmt.Errorf("shard %s upload failed: %w", a.ShardID, err)
			}
			_ = uploadStart
			_ = os.Remove(out)
			lastWork = time.Now()
			if cfg.OnShard != nil {
				cfg.OnShard(a, sha)
			}
			continue
		}

		if shouldSelfDrainAt(lastWork, time.Now(), idle) {
			log.Printf("shortforge-worker self-drain: 0 queued shards for %s", idle)
			return nil
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(poll):
		}
	}
}
