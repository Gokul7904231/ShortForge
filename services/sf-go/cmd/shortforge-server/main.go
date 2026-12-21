package main

import (
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"

	"github.com/shortforge/sf-go/internal/sse"
	"github.com/shortforge/sf-go/internal/store"
)

func main() {
	local := flag.Bool("local", false, "run in local OSS mode with zero external services")
	addr := flag.String("addr", "127.0.0.1:8088", "HTTP listen address")
	stateDir := flag.String("state-dir", filepath.Join(os.TempDir(), "shortforge-server"), "local state directory")
	flag.Parse()

	st, err := store.OpenLocalFileStore(filepath.Join(*stateDir, "jobs.json"))
	if err != nil {
		log.Fatalf("store init failed: %v", err)
	}
	_ = st
	hub := sse.NewHub()

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprintln(w, "ok")
	})
	mux.Handle("/api/v1/events/sse", hub)

	log.Printf("shortforge-server starting local=%v addr=%s state=%s", *local, *addr, *stateDir)
	if err := http.ListenAndServe(*addr, mux); err != nil {
		log.Fatal(err)
	}
}
