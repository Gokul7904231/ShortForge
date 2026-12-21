package router

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
	"testing"
	"time"
)

func TestWFQBurst500BatchInteractiveUnder100ms(t *testing.T) {
	var q WFQScheduler
	for i := 0; i < 500; i++ {
		q.Enqueue(Job{ID: fmt.Sprintf("batch-%d", i), Lane: LaneBatch})
	}
	start := time.Now()
	for i := 0; i < 10; i++ {
		q.Enqueue(Job{ID: fmt.Sprintf("interactive-%d", i), Lane: LaneInteractive})
		j, ok := q.Dequeue()
		if !ok || j.Lane != LaneInteractive {
			t.Fatalf("expected interactive job ahead of 500 batch jobs, got %+v", j)
		}
	}
	elapsed := time.Since(start)
	t.Logf("10 interactive admissions under 500 queued batch jobs elapsed=%v", elapsed)
	if elapsed >= 100*time.Millisecond {
		t.Fatalf("interactive P95 admission %v >= 100ms", elapsed)
	}
}

func TestAIMDLimiter(t *testing.T) {
	a := NewAIMDLimiter(4, 1, 8)
	if got := a.Observe(true); got != 5 {
		t.Fatalf("expected additive increase to 5, got %d", got)
	}
	if got := a.Observe(false); got != 2 {
		t.Fatalf("expected multiplicative decrease to 2, got %d", got)
	}
}

func TestHedgedStragglerCancelsLoser(t *testing.T) {
	var primaryCancelled atomic.Bool
	res, err := RunHedged(
		context.Background(),
		15*time.Millisecond,
		func(ctx context.Context) (string, error) {
			<-ctx.Done()
			primaryCancelled.Store(true)
			return "", ctx.Err()
		},
		func(ctx context.Context) (string, error) {
			return "abc123sha", nil
		},
	)
	if err != nil || res.Winner != "hedge" || res.SHA256 != "abc123sha" {
		t.Fatalf("expected hedge win, got res=%+v err=%v", res, err)
	}
	time.Sleep(15 * time.Millisecond)
	if !primaryCancelled.Load() {
		t.Fatal("expected losing primary context to be cancelled immediately")
	}
}

func TestProviderCatalogAndLifetimeFilter(t *testing.T) {
	if err := ValidateResource(Resource{Provider: "instabox", ResourceID: "instabox-box1", RemainingLifetime: time.Hour}, time.Second, time.Second, time.Second, time.Second); !errors.Is(err, ErrExcludedNode) {
		t.Fatalf("expected box1 excluded, got %v", err)
	}
	if err := ValidateResource(Resource{Provider: "instabox", ResourceID: "instabox-box9", RemainingLifetime: time.Hour}, time.Second, time.Second, time.Second, time.Second); !errors.Is(err, ErrExcludedNode) {
		t.Fatalf("expected box9 excluded, got %v", err)
	}
	if err := ValidateResource(Resource{Provider: "instabox", ResourceID: "instabox-box2", RemainingLifetime: 2 * time.Second}, time.Second, time.Second, time.Second, time.Second); !errors.Is(err, ErrInsufficientLifetime) {
		t.Fatalf("expected insufficient lifetime rejection, got %v", err)
	}
	if err := ValidateResource(Resource{Provider: "instabox", ResourceID: "instabox-box2", RemainingLifetime: time.Minute}, time.Second, time.Second, time.Second, time.Second); err != nil {
		t.Fatalf("expected valid box2 resource, got %v", err)
	}
}
