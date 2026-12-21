package telemetry

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/shortforge/sf-go/internal/okf"
)

// Span is a sanitized, zero-media-byte telemetry record exported via OTLP HTTP.
type Span struct {
	Name       string            `json:"name"`
	Attributes map[string]string `json:"attributes"`
	Timestamp  int64             `json:"timestamp_unix_ms"`
}

// Score exports lightweight F07 metrics (e.g., f07_pass, av_drift_ms) to Langfuse.
type Score struct {
	Name  string  `json:"name"`
	Value float64 `json:"value"`
}

type Exporter struct {
	endpoint string
	headers  map[string]string
	client   *http.Client
	queue    chan []byte
	stopOnce sync.Once
	done     chan struct{}
	mu       sync.Mutex
	dropped  int64
}

func NewExporter(endpoint string, headers map[string]string, queueSize int) *Exporter {
	if queueSize <= 0 {
		queueSize = 64
	}
	e := &Exporter{
		endpoint: strings.TrimRight(endpoint, "/"),
		headers:  headers,
		client:   &http.Client{Timeout: 2 * time.Second},
		queue:    make(chan []byte, queueSize),
		done:     make(chan struct{}),
	}
	go e.loop()
	return e
}

func (e *Exporter) loop() {
	defer close(e.done)
	for payload := range e.queue {
		if e.endpoint == "" {
			continue
		}
		req, err := http.NewRequest(http.MethodPost, e.endpoint, bytes.NewReader(payload))
		if err != nil {
			continue
		}
		req.Header.Set("Content-Type", "application/json")
		for k, v := range e.headers {
			req.Header.Set(k, v)
		}
		resp, err := e.client.Do(req)
		if err == nil && resp != nil {
			_ = resp.Body.Close()
		}
	}
}

// EmitSpan enforces all 4 guardrails:
// (1) drops /healthz and 2s heartbeats,
// (2) scrubs all 11 secret classes via internal/okf.RedactSecrets,
// (3) strips raw media byte keys,
// (4) non-blocking drop-on-full so telemetry outages add 0ms to callers.
func (e *Exporter) EmitSpan(s Span) bool {
	n := strings.ToLower(s.Name)
	if strings.Contains(n, "/healthz") || strings.Contains(n, "heartbeat") {
		return false
	}
	clean := make(map[string]string, len(s.Attributes))
	for k, v := range s.Attributes {
		lk := strings.ToLower(k)
		if lk == "raw_bytes" || lk == "media_bytes" || lk == "video_bytes" || lk == "audio_bytes" {
			continue
		}
		clean[k] = okf.RedactSecrets(v)
	}
	if s.Timestamp == 0 {
		s.Timestamp = time.Now().UnixMilli()
	}
	s.Attributes = clean
	raw, err := json.Marshal(s)
	if err != nil {
		return false
	}
	select {
	case e.queue <- raw:
		return true
	default:
		e.mu.Lock()
		e.dropped++
		e.mu.Unlock()
		return false
	}
}

func (e *Exporter) EmitScore(sc Score) bool {
	raw, err := json.Marshal(sc)
	if err != nil {
		return false
	}
	select {
	case e.queue <- raw:
		return true
	default:
		e.mu.Lock()
		e.dropped++
		e.mu.Unlock()
		return false
	}
}

func (e *Exporter) Dropped() int64 {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.dropped
}

func (e *Exporter) Close() {
	e.stopOnce.Do(func() {
		close(e.queue)
		<-e.done
	})
}
