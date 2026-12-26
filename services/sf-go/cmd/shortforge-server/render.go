package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/shortforge/sf-go/internal/sharding"
)

const (
	defaultRenderFPS    = 30
	defaultRenderWidth  = 1080
	defaultRenderHeight = 1920
	maxRenderSeconds    = 600.0
	maxAudioDownload    = 100 << 20
)

var safeJobIDRe = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

type Receipt struct {
	ContentSHA256    string `json:"content_sha256"`
	Ed25519Signature string `json:"ed25519_signature"`
	PublicKeyHex     string `json:"public_key_hex"`
	KeyID            string `json:"key_id"`
	Passed           bool   `json:"passed"`
	VerifiedAtUnixMs int64  `json:"verified_at_unix_ms"`
}

type RenderManifest struct {
	SchemaVersion     string             `json:"schemaVersion,omitempty"`
	JobID             string             `json:"jobId"`
	ManifestVersion   string             `json:"manifestVersion,omitempty"`
	Scenes            []RenderScene      `json:"scenes,omitempty"`
	LocalRenderIntent *LocalRenderIntent `json:"localRenderIntent,omitempty"`
	Audio             *RenderAudio       `json:"audio,omitempty"`
	AudioPath         string             `json:"audioPath,omitempty"`
	AudioURL          string             `json:"audioUrl,omitempty"`
	ConsumedAudioPath string             `json:"consumedAudioPath,omitempty"`
	ConsumedAudioURL  string             `json:"consumedAudioUrl,omitempty"`
	ConsumedAudioSHA  string             `json:"consumedAudioSha256,omitempty"`
	TimingLedger      json.RawMessage    `json:"timingLedger,omitempty"`
	DurationSeconds   float64            `json:"durationSeconds,omitempty"`
	Resolution        *RenderResolution  `json:"resolution,omitempty"`
	FPS               int                `json:"fps,omitempty"`
	RenderIntent      json.RawMessage    `json:"renderIntent,omitempty"`
}

type RenderResolution struct {
	Width  int `json:"width"`
	Height int `json:"height"`
}

type RenderAudio struct {
	Path            string  `json:"path,omitempty"`
	URL             string  `json:"url,omitempty"`
	SHA256          string  `json:"sha256,omitempty"`
	DurationSeconds float64 `json:"durationSeconds,omitempty"`
}

type RenderAudioTrack struct {
	TrackID         string  `json:"track_id,omitempty"`
	AudioPath       string  `json:"audio_path,omitempty"`
	AudioURL        string  `json:"audio_url,omitempty"`
	StartSeconds    float64 `json:"start_seconds,omitempty"`
	SourceInSeconds float64 `json:"source_in_seconds,omitempty"`
	DurationSeconds float64 `json:"duration_seconds,omitempty"`
	Volume          float64 `json:"volume,omitempty"`
}

type RenderScene struct {
	SceneID         string             `json:"scene_id,omitempty"`
	SceneIDCamel    string             `json:"sceneId,omitempty"`
	NarrationText   string             `json:"narration_text,omitempty"`
	Text            string             `json:"text,omitempty"`
	DurationSeconds float64            `json:"duration_seconds,omitempty"`
	DurationCamel   float64            `json:"durationSeconds,omitempty"`
	AudioTrack      *RenderAudioTrack  `json:"audio_track,omitempty"`
	AudioTracks     []RenderAudioTrack `json:"audio_tracks,omitempty"`
	AudioPath       string             `json:"audio_path,omitempty"`
	AudioURL        string             `json:"audio_url,omitempty"`
	ImageURL        string             `json:"imageUrl,omitempty"`
	OverlayURL      string             `json:"overlayUrl,omitempty"`
	CaptionsAssURL  string             `json:"captionsAssUrl,omitempty"`
	Background      json.RawMessage    `json:"background,omitempty"`
	Shots           json.RawMessage    `json:"shots,omitempty"`
}

type LocalRenderIntent struct {
	ProjectID  string        `json:"project_id,omitempty"`
	Title      string        `json:"title,omitempty"`
	OutputPath string        `json:"output_path,omitempty"`
	Scenes     []RenderScene `json:"scenes,omitempty"`
	Output     *struct {
		Width  int `json:"width"`
		Height int `json:"height"`
		FPS    int `json:"fps"`
	} `json:"output,omitempty"`
	Metadata json.RawMessage `json:"metadata,omitempty"`
}

type TimingLedger struct {
	TotalVideoDurationMs float64                  `json:"totalVideoDurationMs"`
	TotalAudioDurationMs float64                  `json:"totalAudioDurationMs"`
	Segments             map[string]TimingSegment `json:"segments"`
}

type TimingSegment struct {
	FinalAudioDurationMs float64 `json:"finalAudioDurationMs"`
	TrimmedDurationMs    float64 `json:"trimmedDurationMs"`
	RawDurationMs        float64 `json:"rawDurationMs"`
	AudioPath            string  `json:"audioPath"`
}

func (s RenderScene) id() string {
	if v := strings.TrimSpace(s.SceneID); v != "" {
		return v
	}
	if v := strings.TrimSpace(s.SceneIDCamel); v != "" {
		return v
	}
	return ""
}

func (s RenderScene) duration() float64 {
	if s.DurationSeconds > 0 {
		return s.DurationSeconds
	}
	if s.DurationCamel > 0 {
		return s.DurationCamel
	}
	return 0
}

func (s RenderScene) audioTrack() *RenderAudioTrack {
	if s.AudioTrack != nil && (s.AudioTrack.AudioPath != "" || s.AudioTrack.AudioURL != "") {
		return s.AudioTrack
	}
	for i := range s.AudioTracks {
		if s.AudioTracks[i].AudioPath != "" || s.AudioTracks[i].AudioURL != "" {
			return &s.AudioTracks[i]
		}
	}
	if s.AudioPath != "" || s.AudioURL != "" {
		return &RenderAudioTrack{AudioPath: s.AudioPath, AudioURL: s.AudioURL}
	}
	return nil
}

func (m RenderManifest) scenesForRender() []RenderScene {
	if m.LocalRenderIntent != nil && len(m.LocalRenderIntent.Scenes) > 0 {
		return m.LocalRenderIntent.Scenes
	}
	return m.Scenes
}

func (m RenderManifest) globalAudio() *RenderAudio {
	if m.Audio != nil && (m.Audio.Path != "" || m.Audio.URL != "") {
		return m.Audio
	}
	if m.AudioPath != "" || m.AudioURL != "" {
		return &RenderAudio{Path: m.AudioPath, URL: m.AudioURL}
	}
	if m.ConsumedAudioPath != "" || m.ConsumedAudioURL != "" {
		return &RenderAudio{Path: m.ConsumedAudioPath, URL: m.ConsumedAudioURL, SHA256: m.ConsumedAudioSHA}
	}
	return nil
}

func (m RenderManifest) Validate() error {
	m.JobID = strings.TrimSpace(m.JobID)
	if m.JobID == "" {
		return errors.New("RENDER_MANIFEST_JOB_ID_REQUIRED")
	}
	if len(m.JobID) > 200 {
		return errors.New("RENDER_MANIFEST_JOB_ID_TOO_LONG")
	}
	scenes := m.scenesForRender()
	if len(scenes) == 0 {
		return errors.New("RENDER_MANIFEST_SCENES_REQUIRED")
	}
	if len(scenes) > 64 {
		return errors.New("RENDER_MANIFEST_TOO_MANY_SCENES")
	}
	audio := m.globalAudio()
	hasSceneAudio := false
	for _, sc := range scenes {
		if sc.audioTrack() != nil {
			hasSceneAudio = true
			break
		}
	}
	if audio == nil && !hasSceneAudio && len(m.TimingLedger) == 0 {
		return errors.New("RENDER_MANIFEST_AUDIO_REQUIRED")
	}
	if d := m.DurationSeconds; d < 0 || d > maxRenderSeconds {
		return errors.New("RENDER_MANIFEST_DURATION_OUT_OF_RANGE")
	}
	return nil
}

type verifyFunc func(ctx context.Context, bin, file string) (string, *Receipt, error)

func runShortforgeVerify(ctx context.Context, bin, file string) (string, *Receipt, error) {
	if strings.TrimSpace(bin) == "" {
		return "", nil, errors.New("SHORTFORGE_VERIFY_BIN_MISSING")
	}
	out, err := exec.CommandContext(ctx, bin, "verify", "--file", file).CombinedOutput()
	if err != nil {
		return "", nil, fmt.Errorf("SHORTFORGE_VERIFY_FAILED: %w: %s", err, strings.TrimSpace(string(out)))
	}
	var sha string
	for _, field := range strings.Fields(string(out)) {
		if strings.HasPrefix(field, "sha256=") {
			sha = strings.TrimPrefix(field, "sha256=")
		}
	}
	if sha == "" {
		return "", nil, fmt.Errorf("SHORTFORGE_VERIFY_SHA_MISSING: %s", strings.TrimSpace(string(out)))
	}
	signOut, err := exec.CommandContext(ctx, bin, "sign", "--file", file).CombinedOutput()
	if err != nil {
		return "", nil, fmt.Errorf("SHORTFORGE_SIGN_FAILED: %w: %s", err, strings.TrimSpace(string(signOut)))
	}
	var receipt Receipt
	if err := json.Unmarshal(bytes.TrimSpace(signOut), &receipt); err != nil {
		return "", nil, fmt.Errorf("SHORTFORGE_SIGN_INVALID_JSON: %w", err)
	}
	if !receipt.Passed || receipt.ContentSHA256 != sha {
		return "", nil, errors.New("SHORTFORGE_RECEIPT_MISMATCH")
	}
	receiptPath := file + ".receipt.json"
	if err := os.WriteFile(receiptPath, bytes.TrimSpace(signOut), 0o600); err != nil {
		return "", nil, fmt.Errorf("SHORTFORGE_RECEIPT_WRITE_FAILED: %w", err)
	}
	if checkOut, err := exec.CommandContext(ctx, bin, "verify-receipt", "--file", receiptPath).CombinedOutput(); err != nil {
		return "", nil, fmt.Errorf("SHORTFORGE_RECEIPT_INVALID: %w: %s", err, strings.TrimSpace(string(checkOut)))
	}
	return sha, &receipt, nil
}

type scenePlan struct {
	Index       int
	Scene       RenderScene
	SceneID     string
	Duration    float64
	Frames      int
	AudioPath   string
	AudioOffset float64
}

func (s *server) runRender(jobID string, m *RenderManifest) {
	ctx := context.Background()
	s.updateJob(jobID, func(j *jobState) {
		j.Status = "rendering"
		j.Progress = 5
		j.Floors["F06"] = "ACTIVE"
		j.Floors["F07"] = "PENDING"
	})

	fail := func(stage string, err error) {
		s.updateJob(jobID, func(j *jobState) {
			j.Status = "failed"
			j.Error = err.Error()
			if stage == "verify" {
				j.Floors["F06"] = "PASS"
				j.Floors["F07"] = "FAIL"
			} else {
				j.Floors["F06"] = "FAIL"
				j.Floors["F07"] = "PENDING"
			}
			j.F07Verdict = "FAIL"
		})
	}

	plan, totalDuration, err := s.buildScenePlans(ctx, jobID, m)
	if err != nil {
		fail("render", err)
		return
	}
	if totalDuration <= 0 || totalDuration > maxRenderSeconds {
		fail("render", fmt.Errorf("RENDER_DURATION_OUT_OF_RANGE: %.3f", totalDuration))
		return
	}

	renderDir := filepath.Join(s.stateDir, "renders", safeJobID(jobID))
	if err := os.MkdirAll(renderDir, 0o755); err != nil {
		fail("render", fmt.Errorf("RENDER_DIR_CREATE_FAILED: %w", err))
		return
	}

	// box1 is controller-only: dirty scene shards are dispatched to
	// shortforge-worker nodes (claim + upload). box1 never runs FFmpeg shard
	// encoding; it only performs lossless sharding.Concat + shortforge-verify.
	shardPaths := make([]string, len(plan))
	merkleHits := 0
	dirtyShards := 0
	type pendingShard struct {
		task *shardTask
		key  string
		idx  int
	}
	var pending []pendingShard

	for i := range plan {
		p := &plan[i]
		key := merkleKey(p)
		if cached, ok := s.cache.GetSceneHash(key); ok {
			if st, err := os.Stat(cached); err == nil && st.Size() > 0 {
				shardPaths[i] = cached
				merkleHits++
				s.updateJob(jobID, func(j *jobState) {
					j.MerkleHits = merkleHits
					j.DirtyShards = dirtyShards
					j.Progress = 10 + int(20*float64(i+1)/float64(len(plan)))
				})
				continue
			}
		}
		visualURL, err := s.resolveSceneVisual(jobID, p.Scene, i)
		if err != nil {
			fail("render", err)
			return
		}
		overlayURL, err := s.resolveOptionalAsset(jobID, p.Scene.OverlayURL, i, "overlay", ".png")
		if err != nil {
			fail("render", err)
			return
		}
		captionsURL, err := s.resolveOptionalAsset(jobID, p.Scene.CaptionsAssURL, i, "captions", ".ass")
		if err != nil {
			fail("render", err)
			return
		}
		shardPath := filepath.Join(renderDir, fmt.Sprintf("scene_%02d_%s.mp4", i, key[:12]))
		task := s.enqueueShard(jobID, i, p.Frames, shardPath, visualURL, overlayURL, captionsURL)
		pending = append(pending, pendingShard{task: task, key: key, idx: i})
		dirtyShards++
		s.updateJob(jobID, func(j *jobState) {
			j.MerkleHits = merkleHits
			j.DirtyShards = dirtyShards
			j.Progress = 10 + int(20*float64(i+1)/float64(len(plan)))
		})
	}

	waitTimeout := s.shardWaitTimeout
	for _, ps := range pending {
		select {
		case err := <-ps.task.done:
			if err != nil {
				fail("render", fmt.Errorf("RENDER_SHARD_FAILED: %w", err))
				return
			}
		case <-time.After(waitTimeout):
			s.failShard(ps.task.Assignment.ShardID, "SHARD_TIMEOUT")
			fail("render", fmt.Errorf("RENDER_SHARD_TIMEOUT: shard=%s", ps.task.Assignment.ShardID))
			return
		case <-ctx.Done():
			fail("render", ctx.Err())
			return
		}
		if st, err := os.Stat(ps.task.outPath); err != nil || st.Size() == 0 {
			fail("render", fmt.Errorf("RENDER_SHARD_MISSING: %s", ps.task.Assignment.ShardID))
			return
		}
		s.cache.SetSceneHash(ps.key, ps.task.outPath)
		shardPaths[ps.idx] = ps.task.outPath
		s.updateJob(jobID, func(j *jobState) {
			j.Progress = 30 + int(40*float64(ps.idx+1)/float64(len(plan)))
		})
	}

	videoOnly := filepath.Join(renderDir, "video_only.mp4")
	if _, err := sharding.Concat(ctx, shardPaths, videoOnly); err != nil {
		fail("render", fmt.Errorf("RENDER_CONCAT_FAILED: %w", err))
		return
	}

	outPath := filepath.Join(renderDir, "out.mp4")
	if err := muxAudio(ctx, videoOnly, plan, totalDuration, outPath); err != nil {
		fail("render", err)
		return
	}

	driftMs, durationSec, err := probeDriftMs(ctx, outPath)
	if err != nil {
		fail("render", err)
		return
	}

	s.updateJob(jobID, func(j *jobState) {
		j.Status = "verifying"
		j.Progress = 85
		j.Floors["F06"] = "PASS"
		j.Floors["F07"] = "ACTIVE"
		j.AVDriftMs = driftMs
	})

	sha, receipt, err := s.verifyFn(ctx, s.verifyBin, outPath)
	if err != nil {
		fail("verify", fmt.Errorf("F07_VERIFY_FAILED: %w", err))
		return
	}
	if receipt == nil || !receipt.Passed {
		fail("verify", errors.New("F07_VERIFY_FAILED: receipt did not pass"))
		return
	}
	if receipt.ContentSHA256 != sha {
		fail("verify", errors.New("F07_VERIFY_FAILED: receipt content sha mismatch"))
		return
	}

	if err := s.st.CommitResult(jobID, 1, sha); err != nil {
		fail("verify", fmt.Errorf("STORE_COMMIT_FAILED: %w", err))
		return
	}

	st, err := os.Stat(outPath)
	if err != nil {
		fail("verify", fmt.Errorf("RENDER_STAT_FAILED: %w", err))
		return
	}
	absOut, err := filepath.Abs(outPath)
	if err != nil {
		absOut = outPath
	}
	s.updateJob(jobID, func(j *jobState) {
		j.Status = "completed"
		j.Progress = 100
		j.Floors["F06"] = "PASS"
		j.Floors["F07"] = "PASS"
		j.F07Verdict = "PASS"
		j.Receipt = receipt
		j.SHA256 = sha
		j.OutputPath = absOut
		j.VideoURL = "/api/v1/render/" + jobID + "/video"
		j.ByteLength = st.Size()
		j.DurationSeconds = durationSec
		j.AVDriftMs = driftMs
	})
}

func (s *server) buildScenePlans(ctx context.Context, jobID string, m *RenderManifest) ([]scenePlan, float64, error) {
	scenes := m.scenesForRender()
	ledger := parseTimingLedger(m.TimingLedger)
	renderDir := filepath.Join(s.stateDir, "renders", safeJobID(jobID))
	if err := os.MkdirAll(renderDir, 0o755); err != nil {
		return nil, 0, fmt.Errorf("RENDER_DIR_CREATE_FAILED: %w", err)
	}

	global := m.globalAudio()
	var globalPath string
	if global != nil {
		raw := global.Path
		if raw == "" {
			raw = global.URL
		}
		if resolved, ok := resolveAudioFile(ctx, raw, renderDir); ok {
			globalPath = resolved
		}
	}

	plans := make([]scenePlan, 0, len(scenes))
	cursor := 0.0
	for i, sc := range scenes {
		id := sc.id()
		if id == "" {
			id = fmt.Sprintf("scene_%02d", i)
		}
		dur := sc.duration()
		var seg *TimingSegment
		if ledger != nil {
			if v, ok := ledger.Segments[id]; ok {
				seg = &v
				if seg.FinalAudioDurationMs > 0 {
					segDur := seg.FinalAudioDurationMs / 1000.0
					if dur <= 0 || segDur > dur {
						dur = segDur
					}
				}
			}
		}
		if dur <= 0 {
			dur = 2.0
		}
		audioPath := ""
		audioOffset := 0.0
		usedSceneAudio := false
		if tr := sc.audioTrack(); tr != nil {
			raw := tr.AudioPath
			if raw == "" {
				raw = tr.AudioURL
			}
			if resolved, ok := resolveAudioFile(ctx, raw, renderDir); ok {
				audioPath = resolved
				audioOffset = tr.SourceInSeconds
				usedSceneAudio = true
			} else if strings.TrimSpace(raw) != "" {
				return nil, 0, fmt.Errorf("RENDER_SCENE_AUDIO_UNRESOLVABLE: scene=%s", id)
			}
		}
		if !usedSceneAudio && seg != nil && seg.AudioPath != "" {
			if resolved, ok := resolveAudioFile(ctx, seg.AudioPath, renderDir); ok {
				audioPath = resolved
				usedSceneAudio = true
			}
		}
		if !usedSceneAudio {
			if globalPath != "" {
				audioPath = globalPath
				audioOffset = cursor
			} else {
				audioPath = ""
				audioOffset = 0
			}
		}
		frames := int(math.Round(dur * float64(defaultRenderFPS)))
		if frames < 1 {
			frames = 1
		}
		dur = float64(frames) / float64(defaultRenderFPS)
		plans = append(plans, scenePlan{
			Index:       i,
			Scene:       sc,
			SceneID:     id,
			Duration:    dur,
			Frames:      frames,
			AudioPath:   audioPath,
			AudioOffset: audioOffset,
		})
		cursor += dur
	}

	total := cursor
	if ledger != nil && ledger.TotalVideoDurationMs > 0 {
		ledgerTotal := ledger.TotalVideoDurationMs / 1000.0
		if ledgerTotal > 0 && math.Abs(ledgerTotal-total) > 1.0/float64(defaultRenderFPS) && total > 0 {
			scale := ledgerTotal / total
			if scale > 0 && ledgerTotal <= maxRenderSeconds {
				newTotal := 0.0
				for i := range plans {
					plans[i].Frames = int(math.Round(plans[i].Duration * scale * float64(defaultRenderFPS)))
					if plans[i].Frames < 1 {
						plans[i].Frames = 1
					}
					plans[i].Duration = float64(plans[i].Frames) / float64(defaultRenderFPS)
					newTotal += plans[i].Duration
				}
				total = newTotal
			}
		}
	}
	return plans, total, nil
}

func parseTimingLedger(raw json.RawMessage) *TimingLedger {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil
	}
	var l TimingLedger
	if err := json.Unmarshal(raw, &l); err != nil {
		return nil
	}
	if l.TotalVideoDurationMs <= 0 && l.TotalAudioDurationMs <= 0 && len(l.Segments) == 0 {
		return nil
	}
	return &l
}

func resolveAudioFile(ctx context.Context, raw, dir string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", false
	}
	if strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "https://") {
		return downloadAudio(ctx, raw, dir)
	}
	if strings.HasPrefix(raw, "file://") {
		raw = strings.TrimPrefix(raw, "file://")
	}
	if strings.HasPrefix(raw, "cas://") || strings.HasPrefix(raw, "s3://") || strings.HasPrefix(raw, "/api/") {
		return "", false
	}
	abs, err := filepath.Abs(raw)
	if err != nil {
		return "", false
	}
	st, err := os.Stat(abs)
	if err != nil || st.IsDir() || st.Size() == 0 {
		return "", false
	}
	return abs, true
}

func downloadAudio(ctx context.Context, url, dir string) (string, bool) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", false
	}
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil || resp.StatusCode < 200 || resp.StatusCode >= 300 {
		if resp != nil {
			_ = resp.Body.Close()
		}
		return "", false
	}
	defer resp.Body.Close()
	sum := sha256.Sum256([]byte(url))
	name := "audio_" + hex.EncodeToString(sum[:8]) + ".audio"
	path := filepath.Join(dir, name)
	f, err := os.Create(path)
	if err != nil {
		return "", false
	}
	n, copyErr := io.Copy(f, io.LimitReader(resp.Body, maxAudioDownload+1))
	closeErr := f.Close()
	if copyErr != nil || closeErr != nil || n == 0 || n > maxAudioDownload {
		_ = os.Remove(path)
		return "", false
	}
	return path, true
}

func merkleKey(p *scenePlan) string {
	audioSum := "none"
	if p.AudioPath != "" {
		if h, err := sha256FileHex(p.AudioPath); err == nil {
			audioSum = h
		}
	}
	visualRaw, _ := json.Marshal(p.Scene)
	visualSum := sha256.Sum256(visualRaw)
	layout := fmt.Sprintf("%dx%d@%d:%.4fs:%df", defaultRenderWidth, defaultRenderHeight, defaultRenderFPS, p.Duration, p.Frames)
	layoutSum := sha256.Sum256([]byte(layout))
	payload := strings.Join([]string{
		audioSum,
		hex.EncodeToString(visualSum[:]),
		"sf-go-render@1.0.0",
		hex.EncodeToString(layoutSum[:]),
		"locked-html-static-v4",
		p.Scene.OverlayURL,
		p.Scene.CaptionsAssURL,
		"x264_fast_v1",
	}, "|")
	sum := sha256.Sum256([]byte(payload))
	return hex.EncodeToString(sum[:])
}

func sha256FileHex(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func probeMediaInfo(ctx context.Context, path string) (durationSec float64, hasAudio bool, hasVideo bool, err error) {
	info, statErr := os.Stat(path)
	if statErr != nil {
		return 0, false, false, fmt.Errorf("missing file %s: %w", path, statErr)
	}
	if info.Size() == 0 {
		return 0, false, false, fmt.Errorf("empty file (0 bytes): %s", path)
	}
	cmd := exec.CommandContext(ctx, "ffprobe",
		"-v", "error",
		"-show_entries", "format=duration:stream=codec_type",
		"-of", "csv=p=0",
		path,
	)
	out, runErr := cmd.CombinedOutput()
	if runErr != nil {
		return 0, false, false, fmt.Errorf("ffprobe failed for %s: %w: %s", path, runErr, strings.TrimSpace(string(out)))
	}
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		tok := strings.Trim(strings.TrimSpace(line), ",")
		switch tok {
		case "audio":
			hasAudio = true
		case "video":
			hasVideo = true
		default:
			if v, parseErr := strconv.ParseFloat(tok, 64); parseErr == nil && v > durationSec {
				durationSec = v
			}
		}
	}
	return durationSec, hasAudio, hasVideo, nil
}

func muxAudio(ctx context.Context, videoPath string, plans []scenePlan, totalDuration float64, outPath string) error {
	if _, _, hasVideo, err := probeMediaInfo(ctx, videoPath); err != nil || !hasVideo {
		return fmt.Errorf("RENDER_AUDIO_MUX_INVALID_INPUT[video]: %s (hasVideo=%v, err=%v)", videoPath, hasVideo, err)
	}
	audioCache := make(map[string]float64, len(plans))
	args := []string{"-y", "-hide_banner", "-loglevel", "error", "-i", videoPath}
	inputIdx := make([]int, len(plans))
	nextInput := 1
	narratedCount := 0
	for i, p := range plans {
		if strings.TrimSpace(p.AudioPath) == "" {
			inputIdx[i] = -1
			continue
		}
		dur, ok := audioCache[p.AudioPath]
		if !ok {
			probedDur, hasAudio, _, err := probeMediaInfo(ctx, p.AudioPath)
			if err != nil || !hasAudio {
				return fmt.Errorf("RENDER_AUDIO_MUX_INVALID_INPUT[narration scene=%d]: %s (hasAudio=%v, err=%v)", i, p.AudioPath, hasAudio, err)
			}
			dur = probedDur
			audioCache[p.AudioPath] = dur
		}
		// If a non-scene fallback offset exceeds a short clip's duration (e.g. a COUNTDOWN
		// beat falling back to scene[0]'s short narration WAV), treat that beat as non-narrated
		// silence rather than seeking past EOF. Explicit scene audio still fails closed.
		if p.AudioOffset > 0 && p.AudioOffset >= dur {
			if narratedCount > 0 {
				inputIdx[i] = -1
				continue
			}
			return fmt.Errorf("RENDER_AUDIO_MUX_INVALID_INPUT[narration scene=%d]: offset %.4fs >= duration %.4fs for %s", i, p.AudioOffset, dur, p.AudioPath)
		}
		if p.AudioOffset > 0 {
			args = append(args, "-ss", fmt.Sprintf("%.4f", p.AudioOffset))
		}
		args = append(args, "-i", p.AudioPath)
		inputIdx[i] = nextInput
		nextInput++
		narratedCount++
	}
	if narratedCount == 0 {
		return fmt.Errorf("RENDER_AUDIO_SOURCE_MISSING: job has zero narrated scenes")
	}
	var fc strings.Builder
	for i, p := range plans {
		if i > 0 {
			fc.WriteString(";")
		}
		if inputIdx[i] < 0 {
			fmt.Fprintf(&fc, "anullsrc=r=48000:cl=stereo:d=%.4f,atrim=0:%.4f,asetpts=PTS-STARTPTS[a%d]", p.Duration, p.Duration, i)
		} else {
			fmt.Fprintf(&fc, "[%d:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:%.4f,asetpts=PTS-STARTPTS[a%d]", inputIdx[i], p.Duration, i)
		}
	}
	if len(plans) == 1 {
		fc.WriteString(";[a0]anull[aout]")
	} else {
		fc.WriteString(";")
		for i := range plans {
			fmt.Fprintf(&fc, "[a%d]", i)
		}
		fmt.Fprintf(&fc, "concat=n=%d:v=0:a=1[aout]", len(plans))
	}
	args = append(args,
		"-filter_complex", fc.String(),
		"-map", "0:v:0", "-map", "[aout]",
		"-c:v", "copy",
		"-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "128k",
		"-t", fmt.Sprintf("%.4f", totalDuration),
		"-movflags", "+faststart",
		outPath,
	)
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("RENDER_AUDIO_MUX_FAILED: %w: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func probeDriftMs(ctx context.Context, path string) (float64, float64, error) {
	raw, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-print_format", "json", "-show_streams", path).Output()
	if err != nil {
		return 0, 0, fmt.Errorf("RENDER_PROBE_FAILED: %w", err)
	}
	var probe struct {
		Streams []struct {
			CodecType string `json:"codec_type"`
			Duration  string `json:"duration"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(raw, &probe); err != nil {
		return 0, 0, fmt.Errorf("RENDER_PROBE_INVALID: %w", err)
	}
	var vDur, aDur float64
	for _, st := range probe.Streams {
		d, _ := strconv.ParseFloat(st.Duration, 64)
		if st.CodecType == "video" && vDur == 0 {
			vDur = d
		}
		if st.CodecType == "audio" && aDur == 0 {
			aDur = d
		}
	}
	if vDur <= 0 || aDur <= 0 {
		return 0, 0, fmt.Errorf("RENDER_PROBE_STREAMS_MISSING: video=%.3f audio=%.3f", vDur, aDur)
	}
	return math.Abs(vDur-aDur) * 1000, vDur, nil
}

func safeJobID(jobID string) string {
	safe := safeJobIDRe.ReplaceAllString(strings.TrimSpace(jobID), "_")
	safe = strings.Trim(safe, ".")
	if safe == "" || safe == "." || safe == ".." {
		return "job"
	}
	return safe
}
