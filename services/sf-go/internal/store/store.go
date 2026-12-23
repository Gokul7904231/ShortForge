package store

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"sync"
)

var (
	ErrNotFound          = errors.New("STORE_JOB_NOT_FOUND")
	ErrStaleFencingEpoch = errors.New("STORE_STALE_FENCING_EPOCH")
)

type JobRecord struct {
	JobID        string `json:"job_id"`
	Status       string `json:"status"`
	FencingEpoch uint64 `json:"fencing_epoch"`
	ArtifactSHA  string `json:"artifact_sha,omitempty"`
	Quarantined  bool   `json:"quarantined"`
}

// Store defines the transactional job & fencing contract shared by Postgres+River and Local OSS SQLite WAL.
type Store interface {
	CreateJob(jobID string, epoch uint64) error
	GetJob(jobID string) (JobRecord, error)
	AdvanceEpoch(jobID string) (uint64, error)
	CommitResult(jobID string, expectedEpoch uint64, sha256 string) error
	ListJobs() ([]JobRecord, error)
}

// LocalFileStore provides a CGO_ENABLED=0 durable atomic-rename store for Local OSS & restart chaos tests.
type LocalFileStore struct {
	mu   sync.Mutex
	path string
	jobs map[string]JobRecord
}

func OpenLocalFileStore(path string) (*LocalFileStore, error) {
	s := &LocalFileStore{path: path, jobs: make(map[string]JobRecord)}
	if raw, err := os.ReadFile(path); err == nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, &s.jobs); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *LocalFileStore) persistLocked() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(s.jobs, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func (s *LocalFileStore) CreateJob(jobID string, epoch uint64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.jobs[jobID] = JobRecord{JobID: jobID, Status: "QUEUED", FencingEpoch: epoch}
	return s.persistLocked()
}

func (s *LocalFileStore) ListJobs() ([]JobRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]JobRecord, 0, len(s.jobs))
	for _, r := range s.jobs {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].JobID < out[j].JobID })
	return out, nil
}

func (s *LocalFileStore) GetJob(jobID string) (JobRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.jobs[jobID]
	if !ok {
		return JobRecord{}, ErrNotFound
	}
	return r, nil
}

func (s *LocalFileStore) AdvanceEpoch(jobID string) (uint64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.jobs[jobID]
	if !ok {
		return 0, ErrNotFound
	}
	r.FencingEpoch++
	s.jobs[jobID] = r
	if err := s.persistLocked(); err != nil {
		return 0, err
	}
	return r.FencingEpoch, nil
}

// CommitResult enforces conditional fencing_epoch matching (split-brain immunity).
func (s *LocalFileStore) CommitResult(jobID string, expectedEpoch uint64, sha256 string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.jobs[jobID]
	if !ok {
		return ErrNotFound
	}
	if r.FencingEpoch != expectedEpoch {
		r.Quarantined = true
		s.jobs[jobID] = r
		_ = s.persistLocked()
		return ErrStaleFencingEpoch
	}
	r.Status = "COMPLETED"
	r.ArtifactSHA = sha256
	r.Quarantined = false
	s.jobs[jobID] = r
	return s.persistLocked()
}
