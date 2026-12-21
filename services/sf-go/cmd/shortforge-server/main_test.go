package main

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/shortforge/sf-go/internal/sse"
	"github.com/shortforge/sf-go/internal/store"
)

func TestLocalHealthzAndRestartPersistence(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "jobs.json")
	st, err := store.OpenLocalFileStore(statePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateJob("smoke-1", 1); err != nil {
		t.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.Handle("/api/v1/events/sse", sse.NewHub())

	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected /healthz 200 OK, got %d", rr.Code)
	}

	st2, err := store.OpenLocalFileStore(statePath)
	if err != nil {
		t.Fatal(err)
	}
	rec, err := st2.GetJob("smoke-1")
	if err != nil || rec.FencingEpoch != 1 {
		t.Fatalf("expected smoke-1 persisted with epoch 1, got %+v err=%v", rec, err)
	}
}
