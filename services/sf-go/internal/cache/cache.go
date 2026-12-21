package cache

import (
	"sync"
	"time"
)

type CircuitState string

const (
	CircuitClosed      CircuitState = "CLOSED"
	CircuitOpen        CircuitState = "OPEN"
	CircuitHalfOpen    CircuitState = "HALF_OPEN"
	CircuitQuarantined CircuitState = "QUARANTINED"
)

// HotCache provides L1 Merkle SceneHash lookup, sliding-window rate limits, and circuit breakers.
type HotCache interface {
	GetSceneHash(key string) (string, bool)
	SetSceneHash(key, sha256 string)
	AllowRate(key string, limit int, window time.Duration) bool
}

// MemoryCache is the atomic in-memory HotCache for Local OSS and tests.
type MemoryCache struct {
	mu     sync.Mutex
	scenes map[string]string
	hits   map[string][]time.Time
}

func NewMemoryCache() *MemoryCache {
	return &MemoryCache{
		scenes: make(map[string]string),
		hits:   make(map[string][]time.Time),
	}
}

func (c *MemoryCache) GetSceneHash(key string) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	v, ok := c.scenes[key]
	return v, ok
}

func (c *MemoryCache) SetSceneHash(key, sha256 string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.scenes[key] = sha256
}

func (c *MemoryCache) AllowRate(key string, limit int, window time.Duration) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	cutoff := now.Add(-window)
	var kept []time.Time
	for _, ts := range c.hits[key] {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= limit {
		c.hits[key] = kept
		return false
	}
	c.hits[key] = append(kept, now)
	return true
}
