package bus

import (
	"sync"
)

// Message represents a typed envelope carried over the event/kill bus.
type Message struct {
	MsgID   string
	Subject string
	Payload string
}

// Bus provides WorkQueue delivery with MsgID deduplication, SF_DLQ routing, and fast kill signals.
type Bus struct {
	mu      sync.Mutex
	seen    map[string]bool
	dlq     []Message
	kills   chan Message
	deliver chan Message
}

func New() *Bus {
	return &Bus{
		seen:    make(map[string]bool),
		kills:   make(chan Message, 16),
		deliver: make(chan Message, 64),
	}
}

// Publish deduplicates by MsgID and returns false if the message was already seen.
func (b *Bus) Publish(m Message) bool {
	b.mu.Lock()
	if m.MsgID != "" && b.seen[m.MsgID] {
		b.mu.Unlock()
		return false
	}
	if m.MsgID != "" {
		b.seen[m.MsgID] = true
	}
	b.mu.Unlock()
	b.deliver <- m
	return true
}

func (b *Bus) SendToDLQ(m Message) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.dlq = append(b.dlq, m)
}

func (b *Bus) DLQ() []Message {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]Message, len(b.dlq))
	copy(out, b.dlq)
	return out
}

func (b *Bus) PublishKill(m Message) {
	b.kills <- m
}

func (b *Bus) Deliveries() <-chan Message { return b.deliver }
func (b *Bus) Kills() <-chan Message      { return b.kills }
