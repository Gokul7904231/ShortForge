package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/shortforge/sf-go/internal/edition"
	"github.com/shortforge/sf-go/internal/sse"
	"github.com/shortforge/sf-go/internal/store"
)

func TestLocalHealthzXRayAndRestartPersistence(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "jobs.json")
	st, err := store.OpenLocalFileStore(statePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateJob("smoke-1", 1); err != nil {
		t.Fatal(err)
	}

	mux := newMux(sse.NewHub(), edition.OpenSourceLocal)

	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("expected /healthz 200 OK, got %d", rr.Code)
	}

	xr := httptest.NewRecorder()
	mux.ServeHTTP(xr, httptest.NewRequest(http.MethodGet, "/api/v1/xray", nil))
	if xr.Code != http.StatusOK {
		t.Fatalf("expected /api/v1/xray 200 OK, got %d", xr.Code)
	}
	var snap XRaySnapshot
	if err := json.Unmarshal(xr.Body.Bytes(), &snap); err != nil {
		t.Fatal(err)
	}
	if snap.Edition != edition.OpenSourceLocal || !snap.ReadOnly || len(snap.Floors) != 8 {
		t.Fatalf("unexpected xray snapshot: %+v", snap)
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
