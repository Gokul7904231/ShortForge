package main

import (
	"crypto/subtle"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/shortforge/sf-go/internal/cache"
	"github.com/shortforge/sf-go/internal/edition"
	"github.com/shortforge/sf-go/internal/sse"
	"github.com/shortforge/sf-go/internal/store"
	"github.com/shortforge/sf-go/internal/traceutil"
)

var floorIDs = []string{"F00", "F01", "F02", "F03", "F04", "F05", "F06", "F07"}

type XRaySnapshot struct {
	Edition       edition.Edition   `json:"edition"`
	Floors        []string          `json:"floors"`
	FloorStates   map[string]string `json:"floor_states"`
	MerkleHits    int               `json:"merkle_cache_hits"`
	DirtyShards   int               `json:"dirty_shards"`
	AVDriftMs     float64           `json:"av_drift_ms"`
	F07Verified   bool              `json:"f07_verified"`
	F07Receipt    *Receipt          `json:"f07_receipt,omitempty"`
	ReadOnly      bool              `json:"read_only"`
	ActiveWorkers []string          `json:"activeWorkers"`
	Jobs          []RenderJobView   `json:"jobs"`
	UpdatedAtMs   int64             `json:"updated_at_unix_ms"`
}

type RenderTelemetry struct {
	Floors          map[string]string `json:"floors"`
	MerkleCacheHits int               `json:"merkle_cache_hits"`
	DirtyShards     int               `json:"dirty_shards"`
	ActiveWorkers   []string          `json:"active_workers"`
	AVDriftMs       float64           `json:"av_drift_ms"`
	SHA256          string            `json:"sha256"`
	F07Verdict      string            `json:"f07_verdict"`
	F07Receipt      *Receipt          `json:"f07_receipt,omitempty"`
}

type RenderJobView struct {
	JobID           string          `json:"jobId"`
	Status          string          `json:"status"`
	Progress        int             `json:"progress"`
	VideoURL        string          `json:"videoUrl,omitempty"`
	OutputPath      string          `json:"outputPath,omitempty"`
	ByteLength      int64           `json:"byteLength,omitempty"`
	DurationSeconds float64         `json:"durationSeconds,omitempty"`
	Error           string          `json:"error,omitempty"`
	Telemetry       RenderTelemetry `json:"telemetry"`
}

type jobState struct {
	JobID           string
	Status          string
	Progress        int
	Error           string
	OutputPath      string
	VideoURL        string
	ByteLength      int64
	DurationSeconds float64
	FencingEpoch    uint64
	Floors          map[string]string
	MerkleHits      int
	DirtyShards     int
	AVDriftMs       float64
	SHA256          string
	F07Verdict      string
	Receipt         *Receipt
	ActiveWorkers   []string
	TraceID         string
	ParentSpanID    string
	Spans           []traceutil.SpanRecord
}

type workerState struct {
	WorkerID    string
	ActiveJobID string
	Draining    bool
	LastSeen    time.Time
}

type serverConfig struct {
	Edition          edition.Edition
	Store            store.Store
	Hub              *sse.Hub
	StateDir         string
	VerifyBin        string
	Token            string
	VerifyFn         verifyFunc
	Now              func() time.Time
	ShardWaitTimeout time.Duration
}

type server struct {
	ed               edition.Edition
	st               store.Store
	hub              *sse.Hub
	cache            *cache.MemoryCache
	stateDir         string
	verifyBin        string
	token            string
	verifyFn         verifyFunc
	now              func() time.Time
	shardWaitTimeout time.Duration
	mu               sync.Mutex
	jobs             map[string]*jobState
	order            []string
	workers          map[string]workerState
	merkleHits       int
	dirtyShards      int
	lastReceipt      *Receipt
	lastDriftMs      float64
	shardMu          sync.Mutex
	shardQueue       []*shardTask
	shardByID        map[string]*shardTask
	shardSeq         int
}

func newServer(cfg serverConfig) *server {
	hub := cfg.Hub
	if hub == nil {
		hub = sse.NewHub()
	}
	st := cfg.Store
	if st == nil {
		var err error
		st, err = store.OpenLocalFileStore(filepath.Join(os.TempDir(), "shortforge-server-jobs.json"))
		if err != nil {
			log.Fatalf("store init failed: %v", err)
		}
	}
	verifyFn := cfg.VerifyFn
	if verifyFn == nil {
		verifyFn = runShortforgeVerify
	}
	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	verifyBin := cfg.VerifyBin
	if verifyBin == "" {
		verifyBin = os.Getenv("SHORTFORGE_VERIFY_BIN")
	}
	if verifyBin == "" {
		verifyBin = "shortforge-verify"
	}
	shardWait := cfg.ShardWaitTimeout
	if shardWait <= 0 {
		shardWait = 120 * time.Second
	}
	srv := &server{
		ed:               cfg.Edition,
		st:               st,
		hub:              hub,
		cache:            cache.NewMemoryCache(),
		stateDir:         cfg.StateDir,
		verifyBin:        verifyBin,
		token:            cfg.Token,
		verifyFn:         verifyFn,
		now:              now,
		shardWaitTimeout: shardWait,
		jobs:             make(map[string]*jobState),
		workers:          make(map[string]workerState),
		shardByID:        make(map[string]*shardTask),
	}
	srv.rehydrateCompletedJobs()
	return srv
}

// rehydrateCompletedJobs restores committed, receipt-verified jobs after a
// restart so GET /api/v1/render/{id} and /video remain retrievable.
func (s *server) rehydrateCompletedJobs() {
	if s.st == nil || s.stateDir == "" {
		return
	}
	records, err := s.st.ListJobs()
	if err != nil {
		return
	}
	for _, rec := range records {
		if rec.Status != "COMPLETED" || strings.TrimSpace(rec.ArtifactSHA) == "" {
			continue
		}
		outPath := filepath.Join(s.stateDir, "renders", safeJobID(rec.JobID), "out.mp4")
		st, err := os.Stat(outPath)
		if err != nil || st.Size() == 0 {
			continue
		}
		raw, err := os.ReadFile(outPath + ".receipt.json")
		if err != nil {
			continue
		}
		var receipt Receipt
		if err := json.Unmarshal(raw, &receipt); err != nil || !receipt.Passed || receipt.ContentSHA256 != rec.ArtifactSHA {
			continue
		}
		absOut, err := filepath.Abs(outPath)
		if err != nil {
			absOut = outPath
		}
		floors := make(map[string]string, len(floorIDs))
		for _, f := range floorIDs {
			floors[f] = "PASS"
		}
		receiptCopy := receipt
		s.jobs[rec.JobID] = &jobState{
			JobID:         rec.JobID,
			Status:        "completed",
			Progress:      100,
			OutputPath:    absOut,
			VideoURL:      "/api/v1/render/" + rec.JobID + "/video",
			ByteLength:    st.Size(),
			FencingEpoch:  rec.FencingEpoch,
			Floors:        floors,
			SHA256:        rec.ArtifactSHA,
			F07Verdict:    "PASS",
			Receipt:       &receiptCopy,
			ActiveWorkers: []string{},
		}
		s.order = append(s.order, rec.JobID)
	}
	s.mu.Lock()
	s.recomputeAggregatesLocked()
	s.mu.Unlock()
}

func newMux(s *server) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprintln(w, "ok")
	})
	mux.HandleFunc("/api/v1/xray", s.handleXRay)
	mux.HandleFunc("/api/v1/events/sse", s.handleEventsSSE)
	mux.HandleFunc("/api/v1/render", s.handleRenderSubmit)
	mux.HandleFunc("/api/v1/render/", s.handleRenderJob)
	mux.HandleFunc("/api/v1/shards/", s.handleShards)
	mux.HandleFunc("/api/v1/jobs/", s.handleJobSubroute)
	mux.HandleFunc("/api/v1/workers/heartbeat", s.handleHeartbeat)
	return mux
}

func (s *server) recordSpan(jobID string, sp traceutil.SpanRecord) {
	s.mu.Lock()
	defer s.mu.Unlock()
	j := s.jobs[jobID]
	if j == nil {
		return
	}
	if sp.TraceID == "" {
		sp.TraceID = j.TraceID
	}
	if len(j.Spans) < 500 {
		j.Spans = append(j.Spans, sp)
	}
}

func (s *server) handleJobSubroute(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/v1/jobs/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) == 2 && parts[1] == "trace" {
		s.handleJobTrace(w, r, parts[0])
		return
	}
	s.handleJobAsset(w, r)
}

func (s *server) handleJobTrace(w http.ResponseWriter, r *http.Request, jobID string) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "UNAUTHORIZED"})
		return
	}
	s.mu.Lock()
	j := s.jobs[jobID]
	if j == nil {
		s.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "RENDER_JOB_NOT_FOUND"})
		return
	}
	traceID := j.TraceID
	spans := append([]traceutil.SpanRecord(nil), j.Spans...)
	s.mu.Unlock()
	if spans == nil {
		spans = []traceutil.SpanRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"jobId":   jobID,
		"traceId": traceID,
		"spans":   spans,
	})
}

func (s *server) handleXRay(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, s.snapshot())
}

func (s *server) handleEventsSSE(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	raw, _ := json.Marshal(s.snapshot())
	_, _ = fmt.Fprintf(w, "data: %s\n\n", raw)
	flusher.Flush()

	ch, unsub := s.hub.Subscribe()
	defer unsub()
	for {
		select {
		case <-r.Context().Done():
			return
		case msg, ok := <-ch:
			if !ok {
				return
			}
			_, _ = fmt.Fprintf(w, "data: %s\n\n", msg)
			flusher.Flush()
		}
	}
}

func (s *server) authorized(r *http.Request) bool {
	if s.token == "" {
		return s.ed == edition.OpenSourceLocal
	}
	h := strings.TrimSpace(r.Header.Get("Authorization"))
	const prefix = "Bearer "
	if len(h) <= len(prefix) || !strings.EqualFold(h[:len(prefix)], prefix) {
		return false
	}
	got := strings.TrimSpace(h[len(prefix):])
	return subtle.ConstantTimeCompare([]byte(got), []byte(s.token)) == 1
}

func (s *server) handleRenderSubmit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "UNAUTHORIZED"})
		return
	}
	var m RenderManifest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&m); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error":  "MANIFEST_SCHEMA_REJECTED",
			"detail": err.Error(),
		})
		return
	}
	if err := m.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error":  "MANIFEST_SCHEMA_REJECTED",
			"detail": err.Error(),
		})
		return
	}
	m.JobID = strings.TrimSpace(m.JobID)

	s.mu.Lock()
	if existing, ok := s.jobs[m.JobID]; ok {
		view := s.jobViewLocked(existing)
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, view)
		return
	}
	s.mu.Unlock()

	if err := s.st.CreateJob(m.JobID, 1); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "STORE_CREATE_FAILED: " + err.Error()})
		return
	}

	s.mu.Lock()
	floors := make(map[string]string, len(floorIDs))
	for _, f := range floorIDs {
		floors[f] = "PENDING"
	}
	for _, f := range []string{"F00", "F01", "F02", "F03", "F04", "F05"} {
		floors[f] = "PASS"
	}
	floors["F06"] = "ACTIVE"
	tc := traceutil.ParseOrNew(r.Header.Get(traceutil.HeaderName))
	j := &jobState{
		JobID:        m.JobID,
		Status:       "queued",
		Progress:     0,
		FencingEpoch: 1,
		Floors:       floors,
		F07Verdict:   "PENDING",
		TraceID:      tc.TraceID,
		ParentSpanID: tc.ParentSpanID,
	}
	s.jobs[m.JobID] = j
	s.order = append(s.order, m.JobID)
	view := s.jobViewLocked(j)
	s.mu.Unlock()

	s.publishSnapshot()
	go s.runRender(m.JobID, &m)
	writeJSON(w, http.StatusAccepted, view)
}

func (s *server) handleRenderJob(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/v1/render/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "RENDER_JOB_NOT_FOUND"})
		return
	}
	jobID := parts[0]

	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "UNAUTHORIZED"})
		return
	}

	if len(parts) == 2 && parts[1] == "video" {
		s.mu.Lock()
		j := s.jobs[jobID]
		ok := j != nil && j.Status == "completed" && j.F07Verdict == "PASS" && j.OutputPath != ""
		var path string
		if ok {
			path = j.OutputPath
		}
		s.mu.Unlock()
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "RENDER_VIDEO_NOT_READY"})
			return
		}
		http.ServeFile(w, r, path)
		return
	}
	if len(parts) != 1 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "RENDER_JOB_NOT_FOUND"})
		return
	}
	s.mu.Lock()
	j := s.jobs[jobID]
	if j == nil {
		s.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "RENDER_JOB_NOT_FOUND"})
		return
	}
	view := s.jobViewLocked(j)
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, view)
}

type heartbeatRequest struct {
	WorkerID    string `json:"workerId"`
	ActiveJobID string `json:"activeJobId"`
	Draining    bool   `json:"draining"`
}

func (s *server) handleHeartbeat(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "UNAUTHORIZED"})
		return
	}
	var hb heartbeatRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&hb); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "HEARTBEAT_INVALID: " + err.Error()})
		return
	}
	workerID := strings.TrimSpace(hb.WorkerID)
	if workerID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "HEARTBEAT_WORKER_ID_REQUIRED"})
		return
	}
	if strings.Contains(strings.ToLower(workerID), "box9") {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "BOX9_EXCLUDED"})
		return
	}
	s.mu.Lock()
	s.workers[workerID] = workerState{
		WorkerID:    workerID,
		ActiveJobID: hb.ActiveJobID,
		Draining:    hb.Draining,
		LastSeen:    s.now(),
	}
	s.mu.Unlock()
	s.publishSnapshot()
	writeJSON(w, http.StatusOK, map[string]bool{"accepted": true})
}

func (s *server) updateJob(jobID string, fn func(j *jobState)) {
	s.mu.Lock()
	j := s.jobs[jobID]
	if j != nil {
		fn(j)
		j.ActiveWorkers = s.activeWorkersLocked()
		s.recomputeAggregatesLocked()
	}
	s.mu.Unlock()
	if j != nil {
		s.publishSnapshot()
	}
}

func (s *server) recomputeAggregatesLocked() {
	s.merkleHits = 0
	s.dirtyShards = 0
	s.lastReceipt = nil
	s.lastDriftMs = 0
	for i := len(s.order) - 1; i >= 0; i-- {
		j := s.jobs[s.order[i]]
		if j == nil {
			continue
		}
		s.merkleHits += j.MerkleHits
		s.dirtyShards += j.DirtyShards
		if s.lastReceipt == nil && j.Receipt != nil {
			r := *j.Receipt
			s.lastReceipt = &r
			s.lastDriftMs = j.AVDriftMs
		}
	}
}

func (s *server) publishSnapshot() {
	raw, err := json.Marshal(s.snapshot())
	if err != nil {
		return
	}
	s.hub.Publish(string(raw))
}

func (s *server) snapshot() XRaySnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	jobs := make([]RenderJobView, 0, len(s.order))
	for i := len(s.order) - 1; i >= 0; i-- {
		if j := s.jobs[s.order[i]]; j != nil {
			jobs = append(jobs, s.jobViewLocked(j))
		}
	}
	floorStates := make(map[string]string, len(floorIDs))
	for _, f := range floorIDs {
		floorStates[f] = "PENDING"
	}
	if len(s.order) > 0 {
		if latest := s.jobs[s.order[len(s.order)-1]]; latest != nil {
			for k, v := range latest.Floors {
				floorStates[k] = v
			}
		}
	}
	floors := append([]string(nil), floorIDs...)
	return XRaySnapshot{
		Edition:       s.ed,
		Floors:        floors,
		FloorStates:   floorStates,
		MerkleHits:    s.merkleHits,
		DirtyShards:   s.dirtyShards,
		AVDriftMs:     s.lastDriftMs,
		F07Verified:   s.lastReceipt != nil && s.lastReceipt.Passed,
		F07Receipt:    s.lastReceipt,
		ReadOnly:      true,
		ActiveWorkers: s.activeWorkersLocked(),
		Jobs:          jobs,
		UpdatedAtMs:   s.now().UnixMilli(),
	}
}

func (s *server) jobViewLocked(j *jobState) RenderJobView {
	floors := make(map[string]string, len(j.Floors))
	for k, v := range j.Floors {
		floors[k] = v
	}
	workers := append([]string{}, j.ActiveWorkers...)
	if workers == nil {
		workers = []string{}
	}
	var receipt *Receipt
	if j.Receipt != nil {
		r := *j.Receipt
		receipt = &r
	}
	return RenderJobView{
		JobID:           j.JobID,
		Status:          j.Status,
		Progress:        j.Progress,
		VideoURL:        j.VideoURL,
		OutputPath:      j.OutputPath,
		ByteLength:      j.ByteLength,
		DurationSeconds: j.DurationSeconds,
		Error:           j.Error,
		Telemetry: RenderTelemetry{
			Floors:          floors,
			MerkleCacheHits: j.MerkleHits,
			DirtyShards:     j.DirtyShards,
			ActiveWorkers:   workers,
			AVDriftMs:       j.AVDriftMs,
			SHA256:          j.SHA256,
			F07Verdict:      j.F07Verdict,
			F07Receipt:      receipt,
		},
	}
}

func (s *server) activeWorkersLocked() []string {
	now := s.now()
	seen := make(map[string]bool)
	for id, w := range s.workers {
		if !w.Draining && now.Sub(w.LastSeen) <= 15*time.Second {
			seen[id] = true
		}
	}
	for _, j := range s.jobs {
		if j.Status == "rendering" || j.Status == "verifying" {
			seen["box1"] = true
			break
		}
	}
	out := make([]string, 0, len(seen))
	for id := range seen {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func main() {
	local := flag.Bool("local", false, "run in local OSS mode with zero external services")
	addr := flag.String("addr", "127.0.0.1:8088", "HTTP listen address")
	stateDir := flag.String("state-dir", filepath.Join(os.TempDir(), "shortforge-server"), "local state directory")
	verifyBin := flag.String("verify-bin", os.Getenv("SHORTFORGE_VERIFY_BIN"), "path to shortforge-verify binary")
	flag.Parse()

	ed := edition.PrivateHosted
	if *local {
		ed = edition.OpenSourceLocal
	}
	token := strings.TrimSpace(os.Getenv("SF_CONTROL_PLANE_TOKEN"))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("RENDER_WORKER_SECRET"))
	}
	if token == "" && !*local {
		log.Fatal("CONTROL_PLANE_AUTH_REQUIRED: set SF_CONTROL_PLANE_TOKEN or RENDER_WORKER_SECRET")
	}
	st, err := store.OpenLocalFileStore(filepath.Join(*stateDir, "jobs.json"))
	if err != nil {
		log.Fatalf("store init failed: %v", err)
	}
	hub := sse.NewHub()
	srv := newServer(serverConfig{
		Edition:   ed,
		Store:     st,
		Hub:       hub,
		StateDir:  *stateDir,
		VerifyBin: *verifyBin,
		Token:     token,
	})

	log.Printf("shortforge-server starting edition=%s addr=%s state=%s", ed, *addr, *stateDir)
	if err := http.ListenAndServe(*addr, newMux(srv)); err != nil {
		log.Fatal(err)
	}
}
