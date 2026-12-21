package sse

import "testing"

func TestHubFanOutAndDisconnect(t *testing.T) {
	h := NewHub()
	ch1, unsub1 := h.Subscribe()
	ch2, unsub2 := h.Subscribe()
	defer unsub2()

	if got := h.Publish("hello"); got != 2 {
		t.Fatalf("expected 2 deliveries, got %d", got)
	}
	if <-ch1 != "hello" || <-ch2 != "hello" {
		t.Fatal("unexpected SSE payload")
	}
	unsub1()
	if got := h.Publish("after-unsub"); got != 1 {
		t.Fatalf("expected 1 delivery after disconnect, got %d", got)
	}
}
