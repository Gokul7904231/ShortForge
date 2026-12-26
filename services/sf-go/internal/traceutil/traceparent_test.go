package traceutil

import (
	"testing"
)

func TestParseAndFormat(t *testing.T) {
	raw := "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
	ctx, ok := Parse(raw)
	if !ok {
		t.Fatalf("expected valid traceparent, got ok=false")
	}
	if ctx.TraceID != "4bf92f3577b34da6a3ce929d0e0e4736" {
		t.Fatalf("unexpected traceID: %s", ctx.TraceID)
	}
	if ctx.ParentSpanID != "00f067aa0ba902b7" {
		t.Fatalf("unexpected parentSpanID: %s", ctx.ParentSpanID)
	}
	childSpan, childHeader := Child(ctx.TraceID)
	if len(childSpan) != 16 {
		t.Fatalf("expected 16-char child spanId, got %d", len(childSpan))
	}
	parsedChild, ok := Parse(childHeader)
	if !ok {
		t.Fatalf("generated child header failed to parse: %s", childHeader)
	}
	if parsedChild.TraceID != ctx.TraceID {
		t.Fatalf("child traceID mismatch: %s != %s", parsedChild.TraceID, ctx.TraceID)
	}
	if parsedChild.ParentSpanID != childSpan {
		t.Fatalf("child spanID mismatch: %s != %s", parsedChild.ParentSpanID, childSpan)
	}
}

func TestParseRejectsInvalid(t *testing.T) {
	cases := []string{
		"",
		"invalid",
		"01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
		"00-00000000000000000000000000000000-00f067aa0ba902b7-01",
		"00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01",
		"00-zzzz2f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
	}
	for _, tc := range cases {
		if _, ok := Parse(tc); ok {
			t.Fatalf("expected Parse(%q) to fail", tc)
		}
	}
}
