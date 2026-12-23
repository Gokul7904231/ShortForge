package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHeartbeatEndpointAndAuth(t *testing.T) {
	if got := heartbeatEndpoint("http://127.0.0.1:8090/"); got != "http://127.0.0.1:8090/api/v1/workers/heartbeat" {
		t.Fatalf("unexpected endpoint %q", got)
	}
	if got := heartbeatEndpoint("   "); got != "" {
		t.Fatalf("expected empty endpoint for blank base, got %q", got)
	}

	var gotAuth string
	var gotPayload heartbeatPayload
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/workers/heartbeat" || r.Method != http.MethodPost {
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
		}
		gotAuth = r.Header.Get("Authorization")
		if err := json.NewDecoder(r.Body).Decode(&gotPayload); err != nil {
			t.Errorf("decode payload: %v", err)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	err := postHeartbeat(context.Background(), heartbeatEndpoint(srv.URL), "tok", heartbeatPayload{
		WorkerID:    "instabox-box2",
		ActiveJobID: "job-1",
	})
	if err != nil {
		t.Fatalf("postHeartbeat failed: %v", err)
	}
	if gotAuth != "Bearer tok" {
		t.Fatalf("expected bearer auth, got %q", gotAuth)
	}
	if gotPayload.WorkerID != "instabox-box2" || gotPayload.ActiveJobID != "job-1" {
		t.Fatalf("unexpected payload %+v", gotPayload)
	}

	reject := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer reject.Close()
	if err := postHeartbeat(context.Background(), heartbeatEndpoint(reject.URL), "bad", heartbeatPayload{WorkerID: "instabox-box2"}); err == nil {
		t.Fatal("expected heartbeat rejection error")
	}
}
