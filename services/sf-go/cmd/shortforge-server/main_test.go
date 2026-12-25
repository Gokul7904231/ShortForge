package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/shortforge/sf-go/internal/edition"
	"github.com/shortforge/sf-go/internal/sse"
	"github.com/shortforge/sf-go/internal/store"
)

func newTestServer(t *testing.T, token string, verify verifyFunc) *server {
	t.Helper()
	dir := t.TempDir()
	st, err := store.OpenLocalFileStore(filepath.Join(dir, "jobs.json"))
	if err != nil {
		t.Fatal(err)
	}
	return newServer(serverConfig{
		Edition:  edition.OpenSourceLocal,
		Store:    st,
		Hub:      sse.NewHub(),
		StateDir: dir,
		Token:    token,
		VerifyFn: verify,
	})
}

func TestLocalHealthzXRayAndRestartPersistence(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "jobs.json")
	st, err := store.OpenLocalFileStore(statePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateJob("smoke-1", 1); err != nil {
		t.Fatal(err)
	}

	srv := newServer(serverConfig{
		Edition:  edition.OpenSourceLocal,
		Store:    st,
		Hub:      sse.NewHub(),
		StateDir: t.TempDir(),
	})
	mux := newMux(srv)

	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("expected /healthz 200 OK, got %d", rr.Code)
	}

	xr := httptest.NewRecorder()
	mux.ServeHTTP(xr, httptest.NewRequest(http.MethodGet, "/api/v1/xray", nil))
	if xr.Code != http.StatusOK {
		t.Fatalf("expected /api/v1/xray 200 OK, got %d", xr.Code)
	}
	var snap XRaySnapshot
	if err := json.Unmarshal(xr.Body.Bytes(), &snap); err != nil {
		t.Fatal(err)
	}
	if snap.Edition != edition.OpenSourceLocal || !snap.ReadOnly || len(snap.Floors) != 8 {
		t.Fatalf("unexpected xray snapshot: %+v", snap)
	}
	if snap.ActiveWorkers == nil || snap.Jobs == nil {
		t.Fatalf("expected live telemetry arrays in xray snapshot: %+v", snap)
	}

	st2, err := store.OpenLocalFileStore(statePath)
	if err != nil {
		t.Fatal(err)
	}
	rec, err := st2.GetJob("smoke-1")
	if err != nil || rec.FencingEpoch != 1 {
		t.Fatalf("expected smoke-1 persisted with epoch 1, got %+v err=%v", rec, err)
	}
}

func TestRenderEndpointsRequireBearerToken(t *testing.T) {
	srv := newTestServer(t, "test-token", nil)
	mux := newMux(srv)

	body := []byte(`{"jobId":"auth-job","scenes":[{"scene_id":"s1","duration_seconds":1}],"audio":{"path":"nope.wav"}}`)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/render", bytes.NewReader(body))
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without bearer token, got %d", rr.Code)
	}

	req = httptest.NewRequest(http.MethodGet, "/api/v1/render/auth-job", nil)
	rr = httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on GET job without bearer token, got %d", rr.Code)
	}

	req = httptest.NewRequest(http.MethodGet, "/api/v1/render/auth-job", nil)
	req.Header.Set("Authorization", "Bearer test-token")
	rr = httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown job with bearer token, got %d", rr.Code)
	}

	req = httptest.NewRequest(http.MethodGet, "/api/v1/render/auth-job/video", nil)
	rr = httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on GET video without bearer token, got %d", rr.Code)
	}
}

func TestRenderFailClosedWhenVerifierFails(t *testing.T) {
	audio := makeTestWav(t, 1.0)
	var called bool
	verify := func(ctx context.Context, bin, file string) (string, *Receipt, error) {
		called = true
		return "", nil, errors.New("synthetic verifier rejection")
	}
	srv := newTestServer(t, "test-token", verify)
	mux := newMux(srv)
	startFakeWorker(t, mux, "test-token", "instabox-box2")

	manifest := RenderManifest{
		JobID: "fail-closed-job",
		Scenes: []RenderScene{
			{SceneID: "s1", DurationSeconds: 1.0, ImageURL: "https://example.invalid/s1.png"},
		},
		Audio: &RenderAudio{Path: audio},
	}
	view := submitRender(t, mux, "test-token", manifest)
	if view.Status != "queued" {
		t.Fatalf("expected queued accepted job, got %+v", view)
	}
	view = waitForTerminal(t, mux, "test-token", manifest.JobID)
	if view.Status != "failed" {
		t.Fatalf("expected failed job when verifier rejects, got %+v", view)
	}
	if !called {
		t.Fatal("expected shortforge-verify gate to be invoked")
	}
	if view.Telemetry.F07Verdict != "FAIL" || view.Telemetry.Floors["F07"] != "FAIL" {
		t.Fatalf("expected F07 FAIL telemetry, got %+v", view.Telemetry)
	}
	rec, err := srv.st.GetJob(manifest.JobID)
	if err != nil {
		t.Fatal(err)
	}
	if rec.Status == "COMPLETED" || rec.ArtifactSHA != "" {
		t.Fatalf("fail-closed violation: store committed %+v", rec)
	}
	snap := fetchXRay(t, mux)
	if snap.F07Verified {
		t.Fatalf("xray must not report f07_verified on failure: %+v", snap)
	}
}

func TestRenderCompletesWithRealVerifyAndMerkleCache(t *testing.T) {
	bin := buildVerifyBinary(t)
	audio := makeTestWav(t, 2.0)
	dir := t.TempDir()
	st, err := store.OpenLocalFileStore(filepath.Join(dir, "jobs.json"))
	if err != nil {
		t.Fatal(err)
	}
	srv := newServer(serverConfig{
		Edition:   edition.OpenSourceLocal,
		Store:     st,
		Hub:       sse.NewHub(),
		StateDir:  dir,
		VerifyBin: bin,
		Token:     "test-token",
	})
	mux := newMux(srv)
	startFakeWorker(t, mux, "test-token", "instabox-box2")

	manifest := RenderManifest{
		JobID: "e2e-job-1",
		Scenes: []RenderScene{
			{SceneID: "s1", DurationSeconds: 1.0, ImageURL: "https://example.invalid/s1.png"},
			{SceneID: "s2", DurationSeconds: 1.0, ImageURL: "https://example.invalid/s2.png"},
		},
		Audio: &RenderAudio{Path: audio},
	}
	submitRender(t, mux, "test-token", manifest)
	view := waitForTerminal(t, mux, "test-token", manifest.JobID)
	if view.Status != "completed" {
		t.Fatalf("expected completed job, got %+v", view)
	}
	if view.Telemetry.F07Verdict != "PASS" || view.Telemetry.F07Receipt == nil {
		t.Fatalf("expected PASS receipt in telemetry, got %+v", view.Telemetry)
	}
	if view.Telemetry.DirtyShards != 2 || view.Telemetry.MerkleCacheHits != 0 {
		t.Fatalf("expected 2 dirty shards / 0 cache hits on cold render, got %+v", view.Telemetry)
	}
	if view.Telemetry.SHA256 == "" {
		t.Fatalf("expected artifact sha in telemetry, got %+v", view.Telemetry)
	}
	rec, err := st.GetJob(manifest.JobID)
	if err != nil {
		t.Fatal(err)
	}
	if rec.Status != "COMPLETED" || rec.ArtifactSHA != view.Telemetry.SHA256 {
		t.Fatalf("expected committed store record, got %+v", rec)
	}
	vidReq := httptest.NewRequest(http.MethodGet, "/api/v1/render/"+manifest.JobID+"/video", nil)
	vidReq.Header.Set("Authorization", "Bearer test-token")
	vidRR := httptest.NewRecorder()
	mux.ServeHTTP(vidRR, vidReq)
	if vidRR.Code != http.StatusOK || vidRR.Body.Len() == 0 {
		t.Fatalf("expected playable video bytes, got status=%d bytes=%d", vidRR.Code, vidRR.Body.Len())
	}

	manifest2 := manifest
	manifest2.JobID = "e2e-job-2"
	submitRender(t, mux, "test-token", manifest2)
	view2 := waitForTerminal(t, mux, "test-token", manifest2.JobID)
	if view2.Status != "completed" {
		t.Fatalf("expected second completed job, got %+v", view2)
	}
	if view2.Telemetry.MerkleCacheHits != 2 || view2.Telemetry.DirtyShards != 0 {
		t.Fatalf("expected 2 merkle cache hits / 0 dirty shards, got %+v", view2.Telemetry)
	}
	snap := fetchXRay(t, mux)
	if !snap.F07Verified || snap.MerkleHits != 2 || snap.DirtyShards != 2 {
		t.Fatalf("unexpected aggregated xray: hits=%d dirty=%d verified=%v", snap.MerkleHits, snap.DirtyShards, snap.F07Verified)
	}
	if len(snap.Jobs) != 2 {
		t.Fatalf("expected 2 jobs in xray, got %d", len(snap.Jobs))
	}

	st2, err := store.OpenLocalFileStore(filepath.Join(dir, "jobs.json"))
	if err != nil {
		t.Fatal(err)
	}
	restarted := newServer(serverConfig{
		Edition:   edition.OpenSourceLocal,
		Store:     st2,
		Hub:       sse.NewHub(),
		StateDir:  dir,
		VerifyBin: bin,
		Token:     "test-token",
	})
	restartedMux := newMux(restarted)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/render/"+manifest.JobID, nil)
	req.Header.Set("Authorization", "Bearer test-token")
	rr := httptest.NewRecorder()
	restartedMux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected persisted job 200 after restart, got %d: %s", rr.Code, rr.Body.String())
	}
	var rehydrated RenderJobView
	if err := json.Unmarshal(rr.Body.Bytes(), &rehydrated); err != nil {
		t.Fatal(err)
	}
	if rehydrated.Status != "completed" || rehydrated.Telemetry.SHA256 != view.Telemetry.SHA256 || rehydrated.Telemetry.F07Verdict != "PASS" {
		t.Fatalf("expected rehydrated completed job with sha %s, got %+v", view.Telemetry.SHA256, rehydrated)
	}
	vidReq = httptest.NewRequest(http.MethodGet, "/api/v1/render/"+manifest.JobID+"/video", nil)
	vidReq.Header.Set("Authorization", "Bearer test-token")
	vidRR = httptest.NewRecorder()
	restartedMux.ServeHTTP(vidRR, vidReq)
	if vidRR.Code != http.StatusOK || vidRR.Body.Len() == 0 {
		t.Fatalf("expected video bytes after restart, got status=%d bytes=%d", vidRR.Code, vidRR.Body.Len())
	}
	restartedSnap := fetchXRay(t, restartedMux)
	if !restartedSnap.F07Verified || len(restartedSnap.Jobs) != 2 {
		t.Fatalf("expected rehydrated xray job/verification state, got verified=%v jobs=%d", restartedSnap.F07Verified, len(restartedSnap.Jobs))
	}
}

func TestWorkerHeartbeatExcludesBox9AndShowsActiveWorker(t *testing.T) {
	srv := newTestServer(t, "test-token", nil)
	mux := newMux(srv)

	req := httptest.NewRequest(http.MethodPost, "/api/v1/workers/heartbeat", bytes.NewReader([]byte(`{"workerId":"instabox-box9"}`)))
	req.Header.Set("Authorization", "Bearer test-token")
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected box9 heartbeat 403, got %d", rr.Code)
	}

	req = httptest.NewRequest(http.MethodPost, "/api/v1/workers/heartbeat", bytes.NewReader([]byte(`{"workerId":"instabox-box2","activeJobId":"j1"}`)))
	req.Header.Set("Authorization", "Bearer test-token")
	rr = httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected box2 heartbeat 200, got %d", rr.Code)
	}
	snap := fetchXRay(t, mux)
	if len(snap.ActiveWorkers) != 1 || snap.ActiveWorkers[0] != "instabox-box2" {
		t.Fatalf("expected instabox-box2 active, got %+v", snap.ActiveWorkers)
	}
}

func submitRender(t *testing.T, mux http.Handler, token string, manifest RenderManifest) RenderJobView {
	t.Helper()
	raw, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/render", bytes.NewReader(raw))
	req.Header.Set("Authorization", "Bearer "+token)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusAccepted && rr.Code != http.StatusOK {
		t.Fatalf("submit render failed status=%d body=%s", rr.Code, rr.Body.String())
	}
	var view RenderJobView
	if err := json.Unmarshal(rr.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	return view
}

func waitForTerminal(t *testing.T, mux http.Handler, token, jobID string) RenderJobView {
	t.Helper()
	deadline := time.Now().Add(90 * time.Second)
	for time.Now().Before(deadline) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/render/"+jobID, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, req)
		if rr.Code == http.StatusOK {
			var view RenderJobView
			if err := json.Unmarshal(rr.Body.Bytes(), &view); err != nil {
				t.Fatal(err)
			}
			if view.Status == "completed" || view.Status == "failed" {
				return view
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for job %s", jobID)
	return RenderJobView{}
}

func fetchXRay(t *testing.T, mux http.Handler) XRaySnapshot {
	t.Helper()
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/api/v1/xray", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("xray status %d", rr.Code)
	}
	var snap XRaySnapshot
	if err := json.Unmarshal(rr.Body.Bytes(), &snap); err != nil {
		t.Fatal(err)
	}
	return snap
}

func makeTestWav(t *testing.T, duration float64) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "voice.wav")
	cmd := exec.Command("ffmpeg",
		"-y", "-hide_banner", "-loglevel", "error",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
		"-t", strconv.FormatFloat(duration, 'f', 3, 64),
		path,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("generate wav failed: %v: %s", err, string(out))
	}
	return path
}

func buildVerifyBinary(t *testing.T) string {
	t.Helper()
	bin := filepath.Join(t.TempDir(), "shortforge-verify")
	if os.PathSeparator == '\\' {
		bin += ".exe"
	}
	cmd := exec.Command("go", "build", "-o", bin, "./cmd/shortforge-verify")
	cmd.Dir = filepath.Join("..", "..")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build shortforge-verify failed: %v: %s", err, string(out))
	}
	return bin
}
