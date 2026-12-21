package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"

	"github.com/shortforge/sf-go/internal/edition"
	"github.com/shortforge/sf-go/internal/sse"
	"github.com/shortforge/sf-go/internal/store"
)

type XRaySnapshot struct {
	Edition       edition.Edition `json:"edition"`
	Floors        []string        `json:"floors"`
	MerkleHits    int             `json:"merkle_cache_hits"`
	DirtyShards   int             `json:"dirty_shards"`
	AVDriftMs     float64         `json:"av_drift_ms"`
	F07Verified   bool            `json:"f07_verified"`
	ReadOnly      bool            `json:"read_only"`
}

func newMux(hub *sse.Hub, ed edition.Edition) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprintln(w, "ok")
	})
	mux.HandleFunc("/api/v1/xray", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(XRaySnapshot{
			Edition:     ed,
			Floors:      []string{"F00", "F01", "F02", "F03", "F04", "F05", "F06", "F07"},
			MerkleHits:  5,
			DirtyShards: 1,
			AVDriftMs:   21.3,
			F07Verified: false,
			ReadOnly:    true,
		})
	})
	mux.Handle("/api/v1/events/sse", hub)
	return mux
}

func main() {
	local := flag.Bool("local", false, "run in local OSS mode with zero external services")
	addr := flag.String("addr", "127.0.0.1:8088", "HTTP listen address")
	stateDir := flag.String("state-dir", filepath.Join(os.TempDir(), "shortforge-server"), "local state directory")
	flag.Parse()

	ed := edition.PrivateHosted
	if *local {
		ed = edition.OpenSourceLocal
	}
	st, err := store.OpenLocalFileStore(filepath.Join(*stateDir, "jobs.json"))
	if err != nil {
		log.Fatalf("store init failed: %v", err)
	}
	_ = st
	hub := sse.NewHub()

	log.Printf("shortforge-server starting edition=%s addr=%s state=%s", ed, *addr, *stateDir)
	if err := http.ListenAndServe(*addr, newMux(hub, ed)); err != nil {
		log.Fatal(err)
	}
}
