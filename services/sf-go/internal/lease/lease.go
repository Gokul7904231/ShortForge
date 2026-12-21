package lease

import (
	"context"
	"errors"
	"sync"
	"time"
)

const DefaultHeartbeatInterval = 2 * time.Second

// Manager tracks monotonic fencing_epoch leases and graceful DRAINING state.
type Manager struct {
	mu           sync.Mutex
	ownerID      string
	activeJobID  string
	fencingEpoch uint64
	draining     bool
	cancelActive context.CancelFunc
}

func NewManager(ownerID string) *Manager {
	return &Manager{ownerID: ownerID}
}

// Acquire grants a lease only if epoch is strictly greater than the current epoch and not draining.
func (m *Manager) Acquire(parent context.Context, jobID string, epoch uint64) (context.Context, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.draining {
		return nil, errors.New("LEASE_DRAINING: worker is draining and cannot accept new jobs")
	}
	if epoch <= m.fencingEpoch {
		return nil, errors.New("LEASE_STALE_EPOCH: fencing_epoch must be strictly monotonic")
	}
	if m.cancelActive != nil {
		m.cancelActive()
	}
	ctx, cancel := context.WithCancel(parent)
	m.activeJobID = jobID
	m.fencingEpoch = epoch
	m.cancelActive = cancel
	return ctx, nil
}

// Revoke cancels the active job context if the epoch matches or supersedes the current lease.
func (m *Manager) Revoke(jobID string, epoch uint64) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.activeJobID == jobID && epoch >= m.fencingEpoch && m.cancelActive != nil {
		m.cancelActive()
		m.cancelActive = nil
		m.activeJobID = ""
		return true
	}
	return false
}

// BeginDrain transitions worker to DRAINING and stops accepting new leases.
func (m *Manager) BeginDrain() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.draining = true
}

func (m *Manager) Snapshot() (jobID string, epoch uint64, draining bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.activeJobID, m.fencingEpoch, m.draining
}
