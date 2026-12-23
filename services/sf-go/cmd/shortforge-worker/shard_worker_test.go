package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"sync"
	"testing"
	"time"
)

func TestShouldSelfDrainAfter5m(t *testing.T) {
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	if shouldSelfDrain(now.Add(-4*time.Minute-59*time.Second), now) {
		t.Fatal("worker must not self-drain before 5m idle")
	}
	if !shouldSelfDrain(now.Add(-5*time.Minute), now) {
		t.Fatal("worker must self-drain at 5m idle")
	}
	if !shouldSelfDrain(now.Add(-6*time.Minute), now) {
		t.Fatal("worker must self-drain after 5m idle")
	}
	if IdleSelfDrain != 5*time.Minute {
		t.Fatalf("IdleSelfDrain must be 5m, got %s", IdleSelfDrain)
	}
}

func TestClaimShardAndUploadRoundTrip(t *testing.T) {
	var mu sync.Mutex
	var gotWorkerID, gotShardID, gotSHA, gotAuth string
	var gotBody []byte

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/shards/claim":
			var req struct {
				WorkerID string `json:"workerId"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Errorf("decode claim: %v", err)
			}
			mu.Lock()
			gotWorkerID = req.WorkerID
			gotAuth = r.Header.Get("Authorization")
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"claimed": true,
				"shard": ShardAssignment{
					ShardID: "shard-1", JobID: "job-1", SceneIndex: 0,
					Frames: 10, Width: 160, Height: 120, FPS: 10, DurationSeconds: 1.0,
				},
			})
		case "/api/v1/shards/shard-1/upload":
			body, _ := io.ReadAll(r.Body)
			mu.Lock()
			gotShardID = "shard-1"
			gotSHA = r.Header.Get("X-Shard-SHA256")
			gotBody = body
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ctx := context.Background()
	a, claimed, err := claimShard(ctx, srv.URL, "tok", "instabox-box2")
	if err != nil {
		t.Fatalf("claimShard: %v", err)
	}
	if !claimed || a == nil || a.ShardID != "shard-1" || a.Frames != 10 {
		t.Fatalf("unexpected claim: claimed=%v a=%+v", claimed, a)
	}
	if gotWorkerID != "instabox-box2" || gotAuth != "Bearer tok" {
		t.Fatalf("unexpected claim request worker=%q auth=%q", gotWorkerID, gotAuth)
	}

	data := []byte("fake-shard-bytes-for-upload")
	sha := sha256Hex(data)
	if err := uploadShard(ctx, srv.URL, "tok", "instabox-box2", a.ShardID, data, sha); err != nil {
		t.Fatalf("uploadShard: %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if gotShardID != "shard-1" || gotSHA != sha {
		t.Fatalf("unexpected upload headers shard=%q sha=%q", gotShardID, gotSHA)
	}
	if string(gotBody) != string(data) {
		t.Fatalf("upload body mismatch: got %q", string(gotBody))
	}
}

func TestRenderShardWithFFmpeg(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available in PATH")
	}
	dir := t.TempDir()
	a := &ShardAssignment{ShardID: "shard-render-1", Frames: 5, Width: 160, Height: 120, FPS: 10}
	out, err := renderShard(context.Background(), a, dir)
	if err != nil {
		t.Fatalf("renderShard: %v", err)
	}
	info, err := exec.Command("ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", out).Output()
	if err != nil {
		t.Fatalf("ffprobe: %v", err)
	}
	if string(info) == "" {
		t.Fatal("expected ffprobe output for rendered shard")
	}
}

func TestWorkerLoopSelfDrainsWhenIdle(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/shards/claim" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"claimed": false})
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	start := time.Now()
	err := runWorkerLoop(ctx, workerLoopConfig{
		BaseURL:      srv.URL,
		Token:        "tok",
		WorkerID:     "instabox-box2",
		WorkDir:      t.TempDir(),
		PollInterval: 10 * time.Millisecond,
		IdleTimeout:  60 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("runWorkerLoop: %v", err)
	}
	if ctx.Err() != nil {
		t.Fatal("worker loop did not self-drain; hit context timeout instead")
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("self-drain took too long: %s", elapsed)
	}
}
