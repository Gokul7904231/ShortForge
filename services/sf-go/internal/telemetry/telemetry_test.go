package telemetry

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestTelemetryFourGuardrailsAndDelivery(t *testing.T) {
	var mu sync.Mutex
	var got []string
	var gotHeader string

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		got = append(got, string(b))
		gotHeader = r.Header.Get("X-Test-Auth")
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	exp := NewExporter(ts.URL, map[string]string{"X-Test-Auth": "ok"}, 8)

	// (a) /healthz and heartbeat dropped
	if exp.EmitSpan(Span{Name: "GET /healthz"}) {
		t.Fatal("expected /healthz span to be dropped")
	}
	if exp.EmitSpan(Span{Name: "worker.heartbeat.2s"}) {
		t.Fatal("expected heartbeat span to be dropped")
	}

	// (b) Secret redaction + (c) raw media bytes stripped + (e) valid delivery
	if !exp.EmitSpan(Span{
		Name: "render.shard",
		Attributes: map[string]string{
			"token":       "ghp_1234567890abcdefghij123456",
			"media_bytes": "RAWBINARYDATA",
			"content_sha": "abc123",
		},
	}) {
		t.Fatal("expected render.shard span queued")
	}
	if !exp.EmitScore(Score{Name: "av_drift_ms", Value: 21.3}) {
		t.Fatal("expected score queued")
	}
	exp.Close()

	mu.Lock()
	defer mu.Unlock()
	if len(got) != 2 || gotHeader != "ok" {
		t.Fatalf("expected 2 payloads with header, got %d header=%q", len(got), gotHeader)
	}
	if !strings.Contains(got[0], "[REDACTED:GITHUB_PAT]") || strings.Contains(got[0], "RAWBINARYDATA") {
		t.Fatalf("guardrail failed on payload: %s", got[0])
	}
}

func TestTelemetryDropOnFullNeverBlocks(t *testing.T) {
	block := make(chan struct{})
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-block
		w.WriteHeader(http.StatusOK)
	}))
	defer func() {
		close(block)
		ts.Close()
	}()

	exp := NewExporter(ts.URL, nil, 1)
	start := time.Now()
	for i := 0; i < 20; i++ {
		exp.EmitSpan(Span{Name: "render.shard", Attributes: map[string]string{"i": "x"}})
	}
	if elapsed := time.Since(start); elapsed >= 50*time.Millisecond {
		t.Fatalf("EmitSpan blocked caller for %v", elapsed)
	}
	if exp.Dropped() == 0 {
		t.Fatal("expected drop-on-full counter > 0")
	}
}
