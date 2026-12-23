package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/shortforge/sf-go/internal/capabilities"
	"github.com/shortforge/sf-go/internal/lease"
)

var allowedNodes = map[string]bool{
	"instabox-box2": true, "instabox-box3": true, "instabox-box4": true,
	"instabox-box5": true, "instabox-box6": true, "instabox-box7": true,
	"instabox-box8": true, "instabox-box10": true, "instabox-box11": true,
	"instabox-box12": true, "instabox-box13": true,
}

var forbiddenSecrets = map[string]bool{
	"changeme": true, "default": true, "test": true, "secret": true, "password": true, "placeholder": true,
}

func main() {
	mode := flag.String("mode", "fleet", "worker mode: fleet | local")
	workerID := flag.String("worker-id", os.Getenv("WORKER_ID"), "worker node id")
	flag.Parse()

	if *mode != "local" {
		if !allowedNodes[*workerID] {
			log.Fatalf("WORKER_NOT_ALLOWED: %q is not in InstaBox allowlist (use --mode=local for local runs)", *workerID)
		}
		secret := strings.TrimSpace(os.Getenv("RENDER_WORKER_SECRET"))
		if secret == "" || forbiddenSecrets[strings.ToLower(secret)] {
			log.Fatal("WORKER_SECRET_INVALID: missing or placeholder RENDER_WORKER_SECRET")
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	caps, err := capabilities.Discover(ctx)
	if err != nil {
		log.Fatalf("capabilities discovery failed: %v", err)
	}
	lm := lease.NewManager(*workerID)
	fmt.Printf("shortforge-worker ready mode=%s worker=%s os=%s/%s cpus=%d hw=%s\n",
		*mode, *workerID, caps.OS, caps.Arch, caps.CPUCores, caps.HWAccel)

	endpoint := heartbeatEndpoint(os.Getenv("SF_CONTROL_PLANE_URL"))
	token := controlPlaneToken()
	sendHeartbeat := func() {
		if endpoint == "" || *workerID == "" {
			return
		}
		jobID, _, draining := lm.Snapshot()
		if err := postHeartbeat(ctx, endpoint, token, heartbeatPayload{
			WorkerID:    *workerID,
			ActiveJobID: jobID,
			Draining:    draining,
		}); err != nil {
			log.Printf("shortforge-worker heartbeat failed: %v", err)
		}
	}
	sendHeartbeat()

	// Wave 6: claim dirty shards from box1, render with FFmpeg, upload bytes +
	// SHA-256 back, and self-drain after 5m idle with 0 queued shards.
	baseURL := strings.TrimRight(strings.TrimSpace(os.Getenv("SF_CONTROL_PLANE_URL")), "/")
	if baseURL != "" {
		go func() {
			if err := runWorkerLoop(ctx, workerLoopConfig{
				BaseURL:  baseURL,
				Token:    token,
				WorkerID: *workerID,
				WorkDir:  os.TempDir(),
			}); err != nil {
				log.Printf("shortforge-worker shard loop exited: %v", err)
			}
			lm.BeginDrain()
			stop()
		}()
	}

	ticker := time.NewTicker(lease.DefaultHeartbeatInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			lm.BeginDrain()
			fmt.Println("shortforge-worker draining cleanly")
			return
		case <-ticker.C:
			_, _, _ = lm.Snapshot()
			sendHeartbeat()
		}
	}
}
