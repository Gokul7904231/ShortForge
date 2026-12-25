package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/shortforge/sf-go/internal/edition"
	"github.com/shortforge/sf-go/internal/shardenc"
	"github.com/shortforge/sf-go/internal/sse"
	"github.com/shortforge/sf-go/internal/store"
)

func newTestServerWithShardTimeout(t *testing.T, token string, verify verifyFunc, timeout time.Duration) *server {
	t.Helper()
	dir := t.TempDir()
	st, err := store.OpenLocalFileStore(filepath.Join(dir, "jobs.json"))
	if err != nil {
		t.Fatal(err)
	}
	return newServer(serverConfig{
		Edition:          edition.OpenSourceLocal,
		Store:            st,
		Hub:              sse.NewHub(),
		StateDir:         dir,
		Token:            token,
		VerifyFn:         verify,
		ShardWaitTimeout: timeout,
	})
}

// startFakeWorker simulates a shortforge-worker node (box2-8, box10-13):
// it claims dirty shards, renders with FFmpeg, and uploads bytes + SHA-256.
func startFakeWorker(t *testing.T, mux http.Handler, token, workerID string) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	workDir := t.TempDir()
	t.Cleanup(cancel)
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			default:
			}
			body, _ := json.Marshal(map[string]string{"workerId": workerID})
			req := httptest.NewRequest(http.MethodPost, "/api/v1/shards/claim", bytes.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+token)
			rr := httptest.NewRecorder()
			mux.ServeHTTP(rr, req)
			if rr.Code != http.StatusOK {
				time.Sleep(10 * time.Millisecond)
				continue
			}
			var claim struct {
				Claimed bool             `json:"claimed"`
				Shard   *ShardAssignment `json:"shard"`
			}
			if err := json.Unmarshal(rr.Body.Bytes(), &claim); err != nil || !claim.Claimed || claim.Shard == nil {
				time.Sleep(10 * time.Millisecond)
				continue
			}
			imgPath := filepath.Join(workDir, claim.Shard.ShardID+".png")
			if outImg, err := exec.CommandContext(ctx, "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "gradients=s=160x120:c0=0x0f172a:c1=0x38bdf8", "-frames:v", "1", imgPath).CombinedOutput(); err != nil {
				t.Logf("fake worker png failed: %v: %s", err, string(outImg))
				time.Sleep(10 * time.Millisecond)
				continue
			}
			out := filepath.Join(workDir, claim.Shard.ShardID+".mp4")
			if err := shardenc.EncodeImageShard(ctx, imgPath, out, claim.Shard.Frames, claim.Shard.Width, claim.Shard.Height, claim.Shard.FPS); err != nil {
				t.Logf("fake worker encode failed: %v", err)
				time.Sleep(10 * time.Millisecond)
				continue
			}
			data, err := os.ReadFile(out)
			if err != nil {
				t.Logf("fake worker read failed: %v", err)
				continue
			}
			sum := sha256.Sum256(data)
			sha := hex.EncodeToString(sum[:])
			upReq := httptest.NewRequest(http.MethodPost, "/api/v1/shards/"+claim.Shard.ShardID+"/upload", bytes.NewReader(data))
			upReq.Header.Set("Authorization", "Bearer "+token)
			upReq.Header.Set("X-Worker-Id", workerID)
			upReq.Header.Set("X-Shard-SHA256", sha)
			upRR := httptest.NewRecorder()
			mux.ServeHTTP(upRR, upReq)
			if upRR.Code != http.StatusOK {
				t.Logf("fake worker upload failed: %d %s", upRR.Code, upRR.Body.String())
			}
		}
	}()
}

func TestShardClaimUploadAndBox9Rejection(t *testing.T) {
	audio := makeTestWav(t, 1.0)
	srv := newTestServer(t, "test-token", nil)
	mux := newMux(srv)

	// box9 is hard-blocked on both worker endpoints.
	box9Claim := httptest.NewRequest(http.MethodPost, "/api/v1/shards/claim", bytes.NewReader([]byte(`{"workerId":"instabox-box9"}`)))
	box9Claim.Header.Set("Authorization", "Bearer test-token")
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, box9Claim)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected box9 claim 403, got %d", rr.Code)
	}

	box9Upload := httptest.NewRequest(http.MethodPost, "/api/v1/shards/anything/upload", bytes.NewReader([]byte("x")))
	box9Upload.Header.Set("Authorization", "Bearer test-token")
	box9Upload.Header.Set("X-Worker-Id", "instabox-box9")
	box9Upload.Header.Set("X-Shard-SHA256", "deadbeef")
	rr = httptest.NewRecorder()
	mux.ServeHTTP(rr, box9Upload)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected box9 upload 403, got %d", rr.Code)
	}

	// Submit a render and drive the claim + upload endpoints as box2.
	manifest := RenderManifest{
		JobID:  "shard-claim-job",
		Scenes: []RenderScene{{SceneID: "s1", DurationSeconds: 1.0, ImageURL: "https://example.invalid/s1.png"}},
		Audio:  &RenderAudio{Path: audio},
	}
	submitRender(t, mux, "test-token", manifest)

	var assignment *ShardAssignment
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/shards/claim", bytes.NewReader([]byte(`{"workerId":"instabox-box2"}`)))
		req.Header.Set("Authorization", "Bearer test-token")
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Fatalf("claim status %d body=%s", rr.Code, rr.Body.String())
		}
		var resp struct {
			Claimed bool             `json:"claimed"`
			Shard   *ShardAssignment `json:"shard"`
		}
		if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		if resp.Claimed && resp.Shard != nil {
			assignment = resp.Shard
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if assignment == nil {
		t.Fatal("expected a dirty shard to be claimable")
	}
	if assignment.JobID != manifest.JobID || assignment.Frames < 1 {
		t.Fatalf("unexpected assignment %+v", assignment)
	}

	imgPath := filepath.Join(t.TempDir(), assignment.ShardID+".png")
	if outImg, err := exec.Command("ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "gradients=s=160x120:c0=0x0f172a:c1=0x38bdf8", "-frames:v", "1", imgPath).CombinedOutput(); err != nil {
		t.Fatalf("generate png: %v: %s", err, string(outImg))
	}
	out := filepath.Join(t.TempDir(), assignment.ShardID+".mp4")
	if err := shardenc.EncodeImageShard(context.Background(), imgPath, out, assignment.Frames, assignment.Width, assignment.Height, assignment.FPS); err != nil {
		t.Fatalf("encode shard: %v", err)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(data)
	sha := hex.EncodeToString(sum[:])
	up := httptest.NewRequest(http.MethodPost, "/api/v1/shards/"+assignment.ShardID+"/upload", bytes.NewReader(data))
	up.Header.Set("Authorization", "Bearer test-token")
	up.Header.Set("X-Worker-Id", "instabox-box2")
	up.Header.Set("X-Shard-SHA256", sha)
	rr = httptest.NewRecorder()
	mux.ServeHTTP(rr, up)
	if rr.Code != http.StatusOK {
		t.Fatalf("upload failed: status=%d body=%s", rr.Code, rr.Body.String())
	}
	var upResp struct {
		OK      bool   `json:"ok"`
		SHA256  string `json:"sha256"`
		Bytes   int    `json:"byteLength"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &upResp); err != nil {
		t.Fatal(err)
	}
	if !upResp.OK || upResp.SHA256 != sha || upResp.Bytes != len(data) {
		t.Fatalf("unexpected upload response %+v", upResp)
	}
}

func TestShardUploadShaMismatchFailsClosed(t *testing.T) {
	audio := makeTestWav(t, 1.0)
	srv := newTestServer(t, "test-token", nil)
	mux := newMux(srv)

	manifest := RenderManifest{
		JobID:  "shard-sha-job",
		Scenes: []RenderScene{{SceneID: "s1", DurationSeconds: 1.0, ImageURL: "https://example.invalid/s1.png"}},
		Audio:  &RenderAudio{Path: audio},
	}
	submitRender(t, mux, "test-token", manifest)

	var shardID string
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) && shardID == "" {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/shards/claim", bytes.NewReader([]byte(`{"workerId":"instabox-box3"}`)))
		req.Header.Set("Authorization", "Bearer test-token")
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, req)
		var resp struct {
			Claimed bool             `json:"claimed"`
			Shard   *ShardAssignment `json:"shard"`
		}
		_ = json.Unmarshal(rr.Body.Bytes(), &resp)
		if resp.Claimed && resp.Shard != nil {
			shardID = resp.Shard.ShardID
		} else {
			time.Sleep(50 * time.Millisecond)
		}
	}
	if shardID == "" {
		t.Fatal("expected claimable shard")
	}

	up := httptest.NewRequest(http.MethodPost, "/api/v1/shards/"+shardID+"/upload", bytes.NewReader([]byte("not-the-real-bytes")))
	up.Header.Set("Authorization", "Bearer test-token")
	up.Header.Set("X-Worker-Id", "instabox-box3")
	up.Header.Set("X-Shard-SHA256", strings.Repeat("0", 64))
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, up)
	if rr.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 on SHA mismatch, got %d", rr.Code)
	}

	view := waitForTerminal(t, mux, "test-token", manifest.JobID)
	if view.Status != "failed" {
		t.Fatalf("expected failed job after SHA mismatch, got %+v", view)
	}
	if view.Telemetry.Floors["F06"] != "FAIL" {
		t.Fatalf("expected F06 FAIL after shard failure, got %+v", view.Telemetry)
	}
}

func TestServerDoesNotEncodeShardsLocally(t *testing.T) {
	audio := makeTestWav(t, 1.0)
	srv := newTestServerWithShardTimeout(t, "test-token", nil, 900*time.Millisecond)
	mux := newMux(srv)

	manifest := RenderManifest{
		JobID:  "no-local-encode-job",
		Scenes: []RenderScene{{SceneID: "s1", DurationSeconds: 1.0, ImageURL: "https://example.invalid/s1.png"}},
		Audio:  &RenderAudio{Path: audio},
	}
	submitRender(t, mux, "test-token", manifest)
	view := waitForTerminal(t, mux, "test-token", manifest.JobID)
	if view.Status != "failed" {
		t.Fatalf("expected job to fail without a worker (no local shard encoding), got %+v", view)
	}
	if !strings.Contains(view.Error, "SHARD_TIMEOUT") {
		t.Fatalf("expected SHARD_TIMEOUT error proving dispatch-only box1, got %q", view.Error)
	}
	if view.Telemetry.Floors["F06"] != "FAIL" {
		t.Fatalf("expected F06 FAIL, got %+v", view.Telemetry)
	}
	// No shard file may be produced locally on box1.
	renderDir := filepath.Join(srv.stateDir, "renders", safeJobID(manifest.JobID))
	entries, _ := os.ReadDir(renderDir)
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "scene_") && strings.HasSuffix(e.Name(), ".mp4") {
			t.Fatalf("box1 encoded a shard locally: %s", e.Name())
		}
	}
}
