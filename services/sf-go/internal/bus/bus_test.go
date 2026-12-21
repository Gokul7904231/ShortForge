package bus

import (
	"testing"
	"time"
)

func TestBusDedupDLQAndFastKill(t *testing.T) {
	b := New()

	// Duplicate Nats-Msg-Id delivers once.
	if !b.Publish(Message{MsgID: "msg-1", Subject: "sf.work", Payload: "a"}) {
		t.Fatal("expected first publish to succeed")
	}
	if b.Publish(Message{MsgID: "msg-1", Subject: "sf.work", Payload: "a"}) {
		t.Fatal("expected duplicate MsgID to be dropped")
	}
	if got := <-b.Deliveries(); got.MsgID != "msg-1" {
		t.Fatalf("unexpected delivery: %+v", got)
	}

	// Poison message routes to SF_DLQ.
	b.SendToDLQ(Message{MsgID: "poison-1", Subject: "SF_DLQ", Payload: "bad"})
	if len(b.DLQ()) != 1 || b.DLQ()[0].MsgID != "poison-1" {
		t.Fatalf("expected poison message in SF_DLQ, got %+v", b.DLQ())
	}

	// Kill signal arrives in <50ms.
	start := time.Now()
	b.PublishKill(Message{MsgID: "kill-1", Subject: "sf.kill.box2", Payload: "revoke"})
	select {
	case <-b.Kills():
		if elapsed := time.Since(start); elapsed >= 50*time.Millisecond {
			t.Fatalf("kill signal took %v (>=50ms)", elapsed)
		}
	case <-time.After(50 * time.Millisecond):
		t.Fatal("kill signal timed out")
	}
}
