package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"
)

type heartbeatPayload struct {
	WorkerID    string `json:"workerId"`
	ActiveJobID string `json:"activeJobId,omitempty"`
	Draining    bool   `json:"draining"`
}

func heartbeatEndpoint(baseURL string) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		return ""
	}
	return base + "/api/v1/workers/heartbeat"
}

func postHeartbeat(ctx context.Context, endpoint, token string, payload heartbeatPayload) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("heartbeat rejected: HTTP %d", resp.StatusCode)
	}
	return nil
}

func controlPlaneToken() string {
	token := strings.TrimSpace(os.Getenv("SF_CONTROL_PLANE_TOKEN"))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("RENDER_WORKER_SECRET"))
	}
	return token
}
