package lease

import (
	"context"
	"testing"
)

func TestMonotonicFencingEpochAndDrain(t *testing.T) {
	m := NewManager("instabox-box2")

	ctx1, err := m.Acquire(context.Background(), "job-1", 10)
	if err != nil {
		t.Fatalf("expected epoch 10 to acquire: %v", err)
	}
	if _, err := m.Acquire(context.Background(), "job-stale", 10); err == nil {
		t.Fatal("expected equal epoch 10 to be rejected")
	}
	if _, err := m.Acquire(context.Background(), "job-old", 9); err == nil {
		t.Fatal("expected lower epoch 9 to be rejected")
	}

	ctx2, err := m.Acquire(context.Background(), "job-2", 11)
	if err != nil {
		t.Fatalf("expected higher epoch 11 to acquire: %v", err)
	}
	if ctx1.Err() == nil {
		t.Fatal("expected previous lease context to be cancelled on new epoch")
	}
	if !m.Revoke("job-2", 11) || ctx2.Err() == nil {
		t.Fatal("expected Revoke on matching epoch to cancel active context")
	}

	m.BeginDrain()
	if _, err := m.Acquire(context.Background(), "job-3", 12); err == nil {
		t.Fatal("expected Acquire to fail while draining")
	}
}
