package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/shortforge/sf-go/internal/traceutil"
)

const maxShardUploadBytes = 256 << 20 // 256 MiB

var errShardNotFound = errors.New("SHARD_NOT_FOUND")

// ShardAssignment is the work unit handed from box1 (controller) to a worker.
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

type shardTask struct {
	Assignment ShardAssignment
	outPath    string
	done       chan error
	finishOnce sync.Once
}

func (t *shardTask) finish(err error) {
	t.finishOnce.Do(func() {
		t.done <- err
	})
}

func isBox9Worker(workerID string) bool {
	return strings.Contains(strings.ToLower(strings.TrimSpace(workerID)), "box9")
}

func (s *server) enqueueShard(jobID string, sceneIndex, frames int, outPath, visualURL, overlayURL, captionsAssURL string) *shardTask {
	s.shardMu.Lock()
	defer s.shardMu.Unlock()
	s.shardSeq++
	id := fmt.Sprintf("%s-s%02d-%d", jobID, sceneIndex, s.shardSeq)
	var tp string
	s.mu.Lock()
	if j := s.jobs[jobID]; j != nil && j.TraceID != "" {
		_, tp = traceutil.Child(j.TraceID)
	}
	s.mu.Unlock()
	a := ShardAssignment{
		ShardID:         id,
		JobID:           jobID,
		SceneIndex:      sceneIndex,
		Frames:          frames,
		Width:           defaultRenderWidth,
		Height:          defaultRenderHeight,
		FPS:             defaultRenderFPS,
		DurationSeconds: float64(frames) / float64(defaultRenderFPS),
		VisualURL:       visualURL,
		OverlayURL:      overlayURL,
		CaptionsAssURL:  captionsAssURL,
		TraceParent:     tp,
	}
	t := &shardTask{Assignment: a, outPath: outPath, done: make(chan error, 1)}
	s.shardQueue = append(s.shardQueue, t)
	s.shardByID[id] = t
	return t
}

func (s *server) claimShard() (*shardTask, bool) {
	s.shardMu.Lock()
	defer s.shardMu.Unlock()
	if len(s.shardQueue) == 0 {
		return nil, false
	}
	t := s.shardQueue[0]
	s.shardQueue = s.shardQueue[1:]
	return t, true
}

func (s *server) failShard(shardID, reason string) {
	s.shardMu.Lock()
	t := s.shardByID[shardID]
	s.shardMu.Unlock()
	if t != nil {
		t.finish(errors.New(reason))
	}
}

func (s *server) completeShard(shardID string, data []byte) (string, error) {
	s.shardMu.Lock()
	t := s.shardByID[shardID]
	s.shardMu.Unlock()
	if t == nil {
		return "", errShardNotFound
	}
	if err := os.MkdirAll(filepath.Dir(t.outPath), 0o755); err != nil {
		return "", fmt.Errorf("SHARD_DIR_CREATE_FAILED: %w", err)
	}
	tmp := t.outPath + ".upload.tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return "", fmt.Errorf("SHARD_WRITE_FAILED: %w", err)
	}
	if err := os.Rename(tmp, t.outPath); err != nil {
		_ = os.Remove(tmp)
		return "", fmt.Errorf("SHARD_RENAME_FAILED: %w", err)
	}
	sum := sha256.Sum256(data)
	sha := hex.EncodeToString(sum[:])
	t.finish(nil)
	return sha, nil
}

func (s *server) handleShards(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "UNAUTHORIZED"})
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/v1/shards/")
	rest = strings.Trim(rest, "/")
	if rest == "claim" {
		s.handleShardClaim(w, r)
		return
	}
	if strings.HasSuffix(rest, "/upload") {
		shardID := strings.TrimSuffix(rest, "/upload")
		if shardID != "" && !strings.Contains(shardID, "/") {
			s.handleShardUpload(w, r, shardID)
			return
		}
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "SHARD_ENDPOINT_NOT_FOUND"})
}

func (s *server) handleShardClaim(w http.ResponseWriter, r *http.Request) {
	var req struct {
		WorkerID string `json:"workerId"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "SHARD_CLAIM_INVALID: " + err.Error()})
		return
	}
	workerID := strings.TrimSpace(req.WorkerID)
	if workerID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "SHARD_CLAIM_WORKER_ID_REQUIRED"})
		return
	}
	if isBox9Worker(workerID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "BOX9_EXCLUDED"})
		return
	}
	task, ok := s.claimShard()
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"claimed": false})
		return
	}
	s.mu.Lock()
	s.workers[workerID] = workerState{
		WorkerID:    workerID,
		ActiveJobID: task.Assignment.JobID,
		LastSeen:    s.now(),
	}
	s.mu.Unlock()
	s.publishSnapshot()
	writeJSON(w, http.StatusOK, map[string]any{"claimed": true, "shard": task.Assignment})
}

func (s *server) handleShardUpload(w http.ResponseWriter, r *http.Request, shardID string) {
	workerID := strings.TrimSpace(r.Header.Get("X-Worker-Id"))
	if isBox9Worker(workerID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "BOX9_EXCLUDED"})
		return
	}
	expectedSHA := strings.ToLower(strings.TrimSpace(r.Header.Get("X-Shard-SHA256")))
	if expectedSHA == "" {
		s.failShard(shardID, "SHARD_SHA_HEADER_REQUIRED")
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "SHARD_SHA_HEADER_REQUIRED"})
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, maxShardUploadBytes+1))
	if err != nil {
		s.failShard(shardID, "SHARD_READ_FAILED")
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "SHARD_READ_FAILED"})
		return
	}
	if len(data) == 0 || len(data) > maxShardUploadBytes {
		s.failShard(shardID, "SHARD_SIZE_INVALID")
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "SHARD_SIZE_INVALID"})
		return
	}
	sum := sha256.Sum256(data)
	actualSHA := hex.EncodeToString(sum[:])
	if actualSHA != expectedSHA {
		s.failShard(shardID, "SHARD_SHA_MISMATCH")
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{
			"error":  "SHARD_SHA_MISMATCH",
			"actual": actualSHA,
		})
		return
	}
	sha, err := s.completeShard(shardID, data)
	if err != nil {
		if errors.Is(err, errShardNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "SHARD_NOT_FOUND"})
			return
		}
		s.failShard(shardID, "SHARD_STORE_FAILED")
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.shardMu.Lock()
	t := s.shardByID[shardID]
	s.shardMu.Unlock()
	if t != nil {
		encodeMs, _ := strconv.ParseInt(strings.TrimSpace(r.Header.Get("X-SF-Encode-Ms")), 10, 64)
		downloadMs, _ := strconv.ParseInt(strings.TrimSpace(r.Header.Get("X-SF-Download-Ms")), 10, 64)
		uploadMs, _ := strconv.ParseInt(strings.TrimSpace(r.Header.Get("X-SF-Upload-Ms")), 10, 64)
		nodeID := strings.TrimSpace(r.Header.Get("X-SF-Worker-Id"))
		if nodeID == "" {
			nodeID = workerID
		}
		tc := traceutil.ParseOrNew(r.Header.Get(traceutil.HeaderName))
		if t.Assignment.TraceParent != "" {
			if ptc, ok := traceutil.Parse(t.Assignment.TraceParent); ok {
				tc = ptc
			}
		}
		s.recordSpan(t.Assignment.JobID, traceutil.SpanRecord{
			TraceID:      tc.TraceID,
			SpanID:       traceutil.NewSpanID(),
			ParentSpanID: tc.ParentSpanID,
			Name:         "shard_upload",
			NodeID:       nodeID,
			ShardID:      shardID,
			StartedAt:    s.now().UTC().Format(time.RFC3339Nano),
			DurationMs:   downloadMs + encodeMs + uploadMs,
			Status:       "SUCCEEDED",
			DownloadMs:   downloadMs,
			EncodeMs:     encodeMs,
			UploadMs:     uploadMs,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"shardId":    shardID,
		"sha256":     sha,
		"byteLength": len(data),
	})
}
