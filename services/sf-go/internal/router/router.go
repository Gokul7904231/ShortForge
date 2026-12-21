package router

import (
	"context"
	"errors"
	"sync"
	"time"
)

type Lane int

const (
	LaneInteractive Lane = 0 // <10s SLA
	LaneReMaker     Lane = 1
	LaneAdmin       Lane = 2
	LaneBatch       Lane = 3
)

type Job struct {
	ID   string
	Lane Lane
}

// WFQScheduler prioritizes Interactive > ReMaker > Admin > Batch.
type WFQScheduler struct {
	mu    sync.Mutex
	lanes [4][]Job
}

func (q *WFQScheduler) Enqueue(j Job) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.lanes[j.Lane] = append(q.lanes[j.Lane], j)
}

func (q *WFQScheduler) Dequeue() (Job, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	for i := range q.lanes {
		if len(q.lanes[i]) > 0 {
			j := q.lanes[i][0]
			q.lanes[i] = q.lanes[i][1:]
			return j, true
		}
	}
	return Job{}, false
}

// AIMDLimiter scales concurrency up additively when healthy and down multiplicatively on spikes.
type AIMDLimiter struct {
	mu       sync.Mutex
	limit    int
	minLimit int
	maxLimit int
}

func NewAIMDLimiter(initial, minL, maxL int) *AIMDLimiter {
	return &AIMDLimiter{limit: initial, minLimit: minL, maxLimit: maxL}
}

func (a *AIMDLimiter) Observe(healthy bool) int {
	a.mu.Lock()
	defer a.mu.Unlock()
	if healthy {
		if a.limit < a.maxLimit {
			a.limit++
		}
	} else {
		next := a.limit / 2
		if next < a.minLimit {
			next = a.minLimit
		}
		a.limit = next
	}
	return a.limit
}

// HedgeResult carries the winning attempt SHA-256.
type HedgeResult struct {
	SHA256 string
	Winner string
}

// RunHedged launches a primary attempt and spawns a hedged clone after delay, cancelling the loser immediately.
func RunHedged(parent context.Context, delay time.Duration, primary, clone func(context.Context) (string, error)) (HedgeResult, error) {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()

	ch := make(chan HedgeResult, 2)
	errCh := make(chan error, 2)

	go func() {
		sha, err := primary(ctx)
		if err != nil {
			errCh <- err
			return
		}
		ch <- HedgeResult{SHA256: sha, Winner: "primary"}
	}()

	timer := time.NewTimer(delay)
	defer timer.Stop()

	select {
	case res := <-ch:
		cancel()
		return res, nil
	case <-timer.C:
		go func() {
			sha, err := clone(ctx)
			if err != nil {
				errCh <- err
				return
			}
			ch <- HedgeResult{SHA256: sha, Winner: "hedge"}
		}()
	}

	var errs int
	for {
		select {
		case res := <-ch:
			cancel()
			return res, nil
		case err := <-errCh:
			errs++
			if errs >= 2 {
				return HedgeResult{}, err
			}
		case <-parent.Done():
			return HedgeResult{}, parent.Err()
		}
	}
}

var allowedInstaBox = map[string]bool{
	"instabox-box2": true, "instabox-box3": true, "instabox-box4": true,
	"instabox-box5": true, "instabox-box6": true, "instabox-box7": true,
	"instabox-box8": true, "instabox-box10": true, "instabox-box11": true,
	"instabox-box12": true, "instabox-box13": true,
}

// Resource represents Provider -> Account -> Offer -> ProvisionedResource.
type Resource struct {
	Provider           string
	Account            string
	Offer              string
	ResourceID         string
	RemainingLifetime  time.Duration
}

var ErrExcludedNode = errors.New("ROUTER_EXCLUDED_NODE")
var ErrInsufficientLifetime = errors.New("ROUTER_INSUFFICIENT_LIFETIME")

// ValidateResource enforces InstaBox allowlist and lifetime-aware hard filtering.
func ValidateResource(r Resource, execDur, uploadDur, verifyDur, safetyMargin time.Duration) error {
	if r.Provider == "instabox" && !allowedInstaBox[r.ResourceID] {
		return ErrExcludedNode
	}
	needed := execDur + uploadDur + verifyDur + safetyMargin
	if r.RemainingLifetime < needed {
		return ErrInsufficientLifetime
	}
	return nil
}
