package store

import (
	"errors"
	"path/filepath"
	"testing"
)

func TestSplitBrainFencingAndRestartPersistence(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "jobs.json")
	s, err := OpenLocalFileStore(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.CreateJob("job-1", 1); err != nil {
		t.Fatal(err)
	}
	newEpoch, err := s.AdvanceEpoch("job-1")
	if err != nil || newEpoch != 2 {
		t.Fatalf("expected epoch=2, got %d err=%v", newEpoch, err)
	}
	// Zombie worker attempts commit with stale epoch 1 -> rejected + quarantined.
	if err := s.CommitResult("job-1", 1, "stale-sha"); !errors.Is(err, ErrStaleFencingEpoch) {
		t.Fatalf("expected ErrStaleFencingEpoch, got %v", err)
	}

	// Reopen from disk to prove restart durability.
	s2, err := OpenLocalFileStore(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	rec, err := s2.GetJob("job-1")
	if err != nil {
		t.Fatal(err)
	}
	if rec.FencingEpoch != 2 || !rec.Quarantined || rec.Status != "QUEUED" {
		t.Fatalf("unexpected persisted record after restart: %+v", rec)
	}
}
