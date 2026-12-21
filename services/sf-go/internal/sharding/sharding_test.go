package sharding

import (
	"encoding/json"
	"math"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
)

func TestSixShardParallelConcat(t *testing.T) {
	dir := t.TempDir()
	shards := make([]string, 6)
	var wg sync.WaitGroup
	errs := make([]error, 6)

	for i := 0; i < 6; i++ {
		shards[i] = filepath.Join(dir, "shard_"+strconv.Itoa(i)+".mp4")
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			errs[idx] = EncodeTestShard(t.Context(), shards[idx], 2, 440+(idx*60))
		}(i)
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("shard %d failed: %v", i, err)
		}
	}

	out := filepath.Join(dir, "merged.mp4")
	elapsed, err := Concat(t.Context(), shards, out)
	if err != nil {
		t.Fatalf("Concat failed: %v", err)
	}
	t.Logf("6-shard lossless concat elapsed=%dms", elapsed.Milliseconds())

	raw, err := exec.CommandContext(t.Context(), "ffprobe",
		"-v", "error", "-print_format", "json", "-show_streams", out,
	).Output()
	if err != nil {
		t.Fatalf("ffprobe failed: %v", err)
	}
	var probe struct {
		Streams []struct {
			CodecType string `json:"codec_type"`
			CodecName string `json:"codec_name"`
			Width     int    `json:"width"`
			Height    int    `json:"height"`
			Duration  string `json:"duration"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(raw, &probe); err != nil {
		t.Fatal(err)
	}
	var vDur, aDur float64
	var hasV, hasA bool
	for _, s := range probe.Streams {
		d, _ := strconv.ParseFloat(s.Duration, 64)
		if s.CodecType == "video" && s.CodecName == "h264" && s.Width == 1080 && s.Height == 1920 {
			hasV = true
			vDur = d
		}
		if s.CodecType == "audio" && s.CodecName == "aac" {
			hasA = true
			aDur = d
		}
	}
	if !hasV || !hasA {
		t.Fatalf("missing expected streams: hasV=%v hasA=%v", hasV, hasA)
	}
	driftMs := math.Abs(vDur-aDur) * 1000
	t.Logf("merged video=%.3fs audio=%.3fs drift=%.1fms", vDur, aDur, driftMs)
	if driftMs >= 30.0 {
		t.Fatalf("A/V sync drift %.1fms >= 30ms", driftMs)
	}
}
