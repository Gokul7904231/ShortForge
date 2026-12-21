package capabilities

import (
	"bytes"
	"context"
	"errors"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

// HardwareProfile captures runtime-discovered worker capabilities (no hardcoded GPU SKUs).
type HardwareProfile struct {
	CPUCores     int
	OS           string
	Arch         string
	FFmpegPath   string
	FFprobePath  string
	HWAccel      string
	FFmpegCodecs []string
}

// Discover probes local runtime capabilities and fails closed if FFmpeg/FFprobe are unreadable.
func Discover(ctx context.Context) (HardwareProfile, error) {
	if runtime.NumCPU() <= 0 {
		return HardwareProfile{}, errors.New("CAPABILITIES_UNREADABLE: NumCPU returned <= 0")
	}
	ffmpegPath, err := exec.LookPath("ffmpeg")
	if err != nil {
		return HardwareProfile{}, errors.New("CAPABILITIES_MISSING_FFMPEG: ffmpeg not found on PATH")
	}
	ffprobePath, err := exec.LookPath("ffprobe")
	if err != nil {
		return HardwareProfile{}, errors.New("CAPABILITIES_MISSING_FFPROBE: ffprobe not found on PATH")
	}

	probeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(probeCtx, ffmpegPath, "-hide_banner", "-hwaccels").Output()
	if err != nil {
		return HardwareProfile{}, errors.New("CAPABILITIES_FFMPEG_PROBE_FAILED: " + err.Error())
	}

	hw := "cpu"
	for _, line := range strings.Split(string(bytes.TrimSpace(out)), "\n") {
		l := strings.TrimSpace(strings.ToLower(line))
		if l == "cuda" || l == "nvenc" {
			hw = "nvenc"
			break
		}
		if l == "vulkan" && hw == "cpu" {
			hw = "vulkan"
		}
		if l == "qsv" && hw == "cpu" {
			hw = "qsv"
		}
	}

	return HardwareProfile{
		CPUCores:     runtime.NumCPU(),
		OS:           runtime.GOOS,
		Arch:         runtime.GOARCH,
		FFmpegPath:   ffmpegPath,
		FFprobePath:  ffprobePath,
		HWAccel:      hw,
		FFmpegCodecs: []string{"h264", "aac"},
	}, nil
}
