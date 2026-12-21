package scheduler

import (
	"testing"
	"time"
)

func TestSchedulerIdempotencyAndMissedRunCatchUp(t *testing.T) {
	s := New()
	now := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	entries := []Entry{
		{ScheduleID: "missed", NextRunAt: now.Add(-10 * time.Minute)},
		{ScheduleID: "future", NextRunAt: now.Add(10 * time.Minute)},
	}
	first := s.ClaimDue(now, entries)
	if len(first) != 1 || first[0] != "missed" {
		t.Fatalf("expected [missed], got %v", first)
	}
	second := s.ClaimDue(now, entries)
	if len(second) != 0 {
		t.Fatalf("expected idempotent dedup on second claim, got %v", second)
	}
}
