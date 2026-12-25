package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// resolveSceneVisual extracts a real visual source for a scene.
// Local files on box1 are hardlinked/copied into <stateDir>/renders/<safeJobID>/assets/
// and served to authenticated workers via GET /api/v1/jobs/{jobId}/assets/{name}.
// Fails closed with RENDER_VISUAL_SOURCE_MISSING if no readable visual exists.
func (s *server) resolveSceneVisual(jobID string, scene RenderScene, sceneIdx int) (string, error) {
	raw := strings.TrimSpace(scene.ImageURL)
	if raw == "" && len(scene.Background) > 0 {
		var bg struct {
			URL      string `json:"url"`
			Path     string `json:"path"`
			ImageURL string `json:"imageUrl"`
			Image    string `json:"image_url"`
		}
		if err := json.Unmarshal(scene.Background, &bg); err == nil {
			for _, cand := range []string{bg.ImageURL, bg.Image, bg.URL, bg.Path} {
				if v := strings.TrimSpace(cand); v != "" {
					raw = v
					break
				}
			}
		} else {
			var asStr string
			if err := json.Unmarshal(scene.Background, &asStr); err == nil {
				raw = strings.TrimSpace(asStr)
			}
		}
	}
	if raw == "" {
		return "", fmt.Errorf("RENDER_VISUAL_SOURCE_MISSING: scene %d (%s) has no imageUrl or background", sceneIdx, scene.id())
	}
	lower := strings.ToLower(raw)
	if strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") {
		return raw, nil
	}
	// Local file on box1 -> stage into job assets directory for worker fetch.
	abs, err := filepath.Abs(raw)
	if err != nil {
		return "", fmt.Errorf("RENDER_VISUAL_SOURCE_MISSING: scene %d (%s) invalid local path: %q", sceneIdx, scene.id(), raw)
	}
	if st, statErr := os.Stat(abs); statErr != nil || st.IsDir() || st.Size() == 0 {
		return "", fmt.Errorf("RENDER_VISUAL_SOURCE_MISSING: scene %d (%s) local file unreadable: %q", sceneIdx, scene.id(), raw)
	}
	ext := strings.ToLower(filepath.Ext(abs))
	if ext == "" || len(ext) > 6 {
		ext = ".png"
	}
	sj := safeJobID(jobID)
	assetsDir := filepath.Join(s.stateDir, "renders", sj, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		return "", fmt.Errorf("RENDER_VISUAL_STAGE_FAILED: %w", err)
	}
	name := fmt.Sprintf("scene_%02d%s", sceneIdx, ext)
	dst := filepath.Join(assetsDir, name)
	if _, err := os.Stat(dst); err != nil {
		if err := os.Link(abs, dst); err != nil {
			in, err := os.Open(abs)
			if err != nil {
				return "", fmt.Errorf("RENDER_VISUAL_SOURCE_MISSING: %w", err)
			}
			defer in.Close()
			out, err := os.Create(dst)
			if err != nil {
				return "", fmt.Errorf("RENDER_VISUAL_STAGE_FAILED: %w", err)
			}
			_, copyErr := io.Copy(out, in)
			closeErr := out.Close()
			if copyErr != nil || closeErr != nil {
				_ = os.Remove(dst)
				return "", fmt.Errorf("RENDER_VISUAL_STAGE_FAILED: copy error")
			}
		}
	}
	return fmt.Sprintf("/api/v1/jobs/%s/assets/%s", sj, name), nil
}

// resolveOptionalAsset stages an optional overlay PNG or captions .ass file if present.
// Empty raw returns ("", nil). Non-empty unreadable files fail closed.
func (s *server) resolveOptionalAsset(jobID, raw string, sceneIdx int, kind, defaultExt string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	lower := strings.ToLower(raw)
	if strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") {
		return raw, nil
	}
	abs, err := filepath.Abs(raw)
	if err != nil {
		return "", fmt.Errorf("RENDER_%s_MISSING: invalid path %q", strings.ToUpper(kind), raw)
	}
	if st, statErr := os.Stat(abs); statErr != nil || st.IsDir() || st.Size() == 0 {
		return "", fmt.Errorf("RENDER_%s_MISSING: unreadable file %q", strings.ToUpper(kind), raw)
	}
	ext := strings.ToLower(filepath.Ext(abs))
	if ext == "" || len(ext) > 6 {
		ext = defaultExt
	}
	sj := safeJobID(jobID)
	assetsDir := filepath.Join(s.stateDir, "renders", sj, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		return "", fmt.Errorf("RENDER_%s_STAGE_FAILED: %w", strings.ToUpper(kind), err)
	}
	name := fmt.Sprintf("scene_%02d_%s%s", sceneIdx, kind, ext)
	dst := filepath.Join(assetsDir, name)
	if _, err := os.Stat(dst); err != nil {
		if err := os.Link(abs, dst); err != nil {
			in, err := os.Open(abs)
			if err != nil {
				return "", fmt.Errorf("RENDER_%s_MISSING: %w", strings.ToUpper(kind), err)
			}
			defer in.Close()
			out, err := os.Create(dst)
			if err != nil {
				return "", fmt.Errorf("RENDER_%s_STAGE_FAILED: %w", strings.ToUpper(kind), err)
			}
			_, copyErr := io.Copy(out, in)
			closeErr := out.Close()
			if copyErr != nil || closeErr != nil {
				_ = os.Remove(dst)
				return "", fmt.Errorf("RENDER_%s_STAGE_FAILED: copy error", strings.ToUpper(kind))
			}
		}
	}
	return fmt.Sprintf("/api/v1/jobs/%s/assets/%s", sj, name), nil
}

// handleJobAsset serves GET /api/v1/jobs/{jobId}/assets/{name} to authenticated workers.
func (s *server) handleJobAsset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.authorized(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	rel := strings.TrimPrefix(r.URL.Path, "/api/v1/jobs/")
	parts := strings.Split(rel, "/")
	if len(parts) != 3 || parts[1] != "assets" || parts[0] == "" || parts[2] == "" {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	sj := safeJobID(parts[0])
	name := filepath.Base(parts[2])
	if name == "." || name == ".." || strings.ContainsAny(name, `/\`) {
		http.Error(w, "bad asset name", http.StatusBadRequest)
		return
	}
	full := filepath.Join(s.stateDir, "renders", sj, "assets", name)
	if _, err := os.Stat(full); err != nil {
		http.Error(w, "asset not found", http.StatusNotFound)
		return
	}
	http.ServeFile(w, r, full)
}
