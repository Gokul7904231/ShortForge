// Package traceutil implements minimal, zero-dependency W3C Trace Context
// (traceparent) parsing, child span generation, and lightweight SpanRecord
// definitions for ShortForge Go services.
package traceutil

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strings"
)

const HeaderName = "traceparent"

// SpanRecord is a lightweight, JSON-serializable execution span captured by
// shortforge-server and correlated with TypeScript spans via TraceID.
type SpanRecord struct {
	TraceID      string `json:"traceId"`
	SpanID       string `json:"spanId"`
	ParentSpanID string `json:"parentSpanId,omitempty"`
	Name         string `json:"name"`
	NodeID       string `json:"nodeId,omitempty"`
	ShardID      string `json:"shardId,omitempty"`
	StartedAt    string `json:"startedAt"`
	DurationMs   int64  `json:"durationMs"`
	Status       string `json:"status"`
	ErrorCode    string `json:"errorCode,omitempty"`
	DownloadMs   int64  `json:"downloadMs,omitempty"`
	EncodeMs     int64  `json:"encodeMs,omitempty"`
	UploadMs     int64  `json:"uploadMs,omitempty"`
}

// Context holds the parsed components of a W3C traceparent header.
type Context struct {
	TraceID      string
	ParentSpanID string
	Flags        string
}

// Parse validates and parses a W3C traceparent header ("00-<32hex>-<16hex>-<2hex>").
func Parse(header string) (Context, bool) {
	parts := strings.Split(strings.TrimSpace(header), "-")
	if len(parts) != 4 {
		return Context{}, false
	}
	version, traceID, spanID, flags := parts[0], strings.ToLower(parts[1]), strings.ToLower(parts[2]), strings.ToLower(parts[3])
	if version != "00" || len(traceID) != 32 || len(spanID) != 16 || len(flags) != 2 {
		return Context{}, false
	}
	if !isHex(traceID) || !isHex(spanID) || !isHex(flags) {
		return Context{}, false
	}
	if traceID == strings.Repeat("0", 32) || spanID == strings.Repeat("0", 16) {
		return Context{}, false
	}
	return Context{TraceID: traceID, ParentSpanID: spanID, Flags: flags}, true
}

// ParseOrNew parses an incoming header if valid, otherwise generates a fresh trace context.
func ParseOrNew(header string) Context {
	if ctx, ok := Parse(header); ok {
		return ctx
	}
	return Context{
		TraceID:      NewTraceID(),
		ParentSpanID: NewSpanID(),
		Flags:        "01",
	}
}

// NewTraceID returns 16 random bytes encoded as 32 lowercase hex characters.
func NewTraceID() string {
	return randomHex(16)
}

// NewSpanID returns 8 random bytes encoded as 16 lowercase hex characters.
func NewSpanID() string {
	return randomHex(8)
}

// Format encodes a traceId and spanId as a sampled W3C traceparent header.
func Format(traceID, spanID string) string {
	return fmt.Sprintf("00-%s-%s-01", strings.ToLower(traceID), strings.ToLower(spanID))
}

// Child returns a new child spanID and formatted traceparent header sharing traceID.
func Child(traceID string) (spanID string, traceparent string) {
	spanID = NewSpanID()
	return spanID, Format(traceID, spanID)
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		// Fallback is unreachable on modern Linux/Windows kernels, but avoid all-zero IDs.
		for i := range b {
			b[i] = byte(i + 1)
		}
	}
	return hex.EncodeToString(b)
}

func isHex(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return false
		}
	}
	return true
}
