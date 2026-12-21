package graph

import (
	"fmt"
	"path/filepath"
	"sort"
	"testing"
	"time"
)

func TestRebuildDigestAndSnapshotDeterminism(t *testing.T) {
	build := func() *MemoryStore {
		s := NewMemoryStore()
		s.UpsertNode(Node{ID: "job-1", Type: NodeJob, EpistemicState: "observed", Lifecycle: "active", Verification: "verified"})
		s.UpsertNode(Node{ID: "wo-1", Type: NodeWorkOrder})
		s.AddEdge(Edge{From: "job-1", To: "wo-1", Type: EdgeAssignedTo})
		return s
	}
	d1 := build().Digest()
	d2 := build().Digest()
	if d1 != d2 {
		t.Fatalf("rebuild digests diverged: %s vs %s", d1, d2)
	}
	snap := filepath.Join(t.TempDir(), "graph.json")
	s := build()
	if err := s.SaveSnapshot(snap); err != nil {
		t.Fatal(err)
	}
	reloaded := NewMemoryStore()
	if err := reloaded.LoadSnapshot(snap); err != nil {
		t.Fatal(err)
	}
	if reloaded.Digest() != d1 {
		t.Fatalf("snapshot digest mismatch: %s vs %s", reloaded.Digest(), d1)
	}
}

func TestFiveTraversals50kEdgesUnder15msP95(t *testing.T) {
	s := NewMemoryStore()
	for i := 0; i < 50000; i++ {
		from := fmt.Sprintf("n-%d", i)
		to := fmt.Sprintf("n-%d", i+1)
		s.AddEdge(Edge{From: from, To: to, Type: EdgeDependsOn})
	}
	// Seed Healer recurring incident pattern (>=3).
	for i := 0; i < 3; i++ {
		s.AddEdge(Edge{From: fmt.Sprintf("inc-%d", i), To: "rc-oom", Type: EdgeCausedBy})
	}
	if count, alert := HealerSystemicPattern(s, "rc-oom"); !alert || count != 3 {
		t.Fatalf("expected Healer systemic alert at count=3, got count=%d alert=%v", count, alert)
	}

	const iters = 25
	durations := make([]time.Duration, iters)
	for i := 0; i < iters; i++ {
		start := time.Now()
		_ = SlayerBlastRadius(s, "n-100")
		_ = ReMakerSurgicalRepair(s, "n-200")
		_, _ = HealerSystemicPattern(s, "rc-oom")
		_ = AdvisorOptimizationRank(s, "n-300")
		_ = AuditorImmutableLineage(s, "n-400")
		durations[i] = time.Since(start)
	}
	sort.Slice(durations, func(i, j int) bool { return durations[i] < durations[j] })
	p50 := durations[iters/2]
	p95 := durations[(iters*95)/100]
	t.Logf("50k-edge 5-traversal combined p50=%v p95=%v", p50, p95)
	if p95 >= 15*time.Millisecond {
		t.Fatalf("p95 latency %v >= 15ms", p95)
	}
}
