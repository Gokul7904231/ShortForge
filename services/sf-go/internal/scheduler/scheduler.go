package scheduler

import (
	"sync"
	"time"
)

type Entry struct {
	ScheduleID string
	NextRunAt  time.Time
}

// Scheduler enforces idempotency-key deduplication and missed-run catch-up.
type Scheduler struct {
	mu      sync.Mutex
	claimed map[string]bool
}

func New() *Scheduler {
	return &Scheduler{claimed: make(map[string]bool)}
}

func (s *Scheduler) ClaimDue(now time.Time, entries []Entry) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var fired []string
	for _, e := range entries {
		if e.NextRunAt.After(now) {
			continue
		}
		key := e.ScheduleID + "|" + e.NextRunAt.UTC().Format(time.RFC3339)
		if s.claimed[key] {
			continue
		}
		s.claimed[key] = true
		fired = append(fired, e.ScheduleID)
	}
	return fired
}
