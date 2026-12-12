import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
  RenderArtifactVerifier,
  isG11SampleCountWithinTolerance,
} from "../core/fabric/verification/RenderArtifactVerifier";

const REPO_ROOT = path.resolve(process.cwd(), "..", "..");
const FIXTURES_ROOT = path.join(REPO_ROOT, "tests", "fixtures", "media");
const GOOD_FIXTURE = path.join(FIXTURES_ROOT, "good", "doctrine_valid.mp4");

function makeRequest(filePath: string, durationSeconds = 2.0) {
  const bytes = fs.readFileSync(filePath);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return {
    artifact: {
      artifactId: `art_${path.basename(filePath, ".mp4")}`,
      role: "output_mp4" as const,
      sha256,
      byteLength: bytes.length,
      mimeType: "video/mp4",
      uri: filePath,
    },
    approvedRoots: [FIXTURES_ROOT, REPO_ROOT],
    expected: {
      width: 1080,
      height: 1920,
      fps: 30,
      durationSeconds,
      durationToleranceSeconds: 0.1,
      videoCodec: "h264",
      audioCodec: "aac",
      requireAudio: true,
    },
  };
}

describe("G11 bounded priming-sample tolerance", () => {
  it("allows <= 1024 sample delta only when A/V drift < 50ms, and rejects > 1024 or >= 50ms", () => {
    expect(isG11SampleCountWithinTolerance(200000, 200000, 0)).toBe(true);
    // Priming/AAC-frame boundary deficit observed on box2 (199680 vs 200000, delta=320, drift=6.67ms)
    expect(isG11SampleCountWithinTolerance(199680, 200000, 0.00667)).toBe(true);
    expect(isG11SampleCountWithinTolerance(198976, 200000, 0.0213)).toBe(true);
    // Rejects > 1024 samples even when drift < 50ms
    expect(isG11SampleCountWithinTolerance(198975, 200000, 0.0214)).toBe(false);
    expect(isG11SampleCountWithinTolerance(198464, 200000, 0.032)).toBe(false);
    // Rejects <= 1024 samples when A/V drift >= 50ms
    expect(isG11SampleCountWithinTolerance(199680, 200000, 0.05)).toBe(false);
    expect(isG11SampleCountWithinTolerance(199680, 200000, 0.06)).toBe(false);
  });

  it("passes known-good doctrine_valid.mp4 through full RenderArtifactVerifier", async () => {
    const verifier = new RenderArtifactVerifier();
    const result = await verifier.verify(makeRequest(GOOD_FIXTURE, 2.0));
    expect(result.status).toBe("PASS");
    expect(result.checks).toContain("G11_SAMPLE_EXACT");
  }, 30000);

  it("passes G11 when observed audio samples are within 1024 of expected (320-sample AAC boundary deficit) and drift < 50ms", async () => {
    const verifier = new RenderArtifactVerifier();
    const probeSpy = vi.spyOn(verifier as any, "ffprobe").mockResolvedValueOnce({
      streams: [
        {
          codec_type: "video",
          codec_name: "h264",
          width: 1080,
          height: 1920,
          r_frame_rate: "30/1",
          pix_fmt: "yuv420p",
          color_space: "bt709",
          color_transfer: "bt709",
          color_primaries: "bt709",
          color_range: "tv",
          duration: "4.166667",
          nb_read_frames: "125",
        },
        {
          codec_type: "audio",
          codec_name: "aac",
          sample_rate: "48000",
          channels: 2,
          time_base: "1/48000",
          duration_ts: 199680,
          duration: "4.160000",
        },
      ],
      format: { format_name: "mov,mp4", duration: "4.166667" },
    });
    vi.spyOn(verifier as any, "verifyFaststart").mockResolvedValueOnce(undefined);
    vi.spyOn(verifier as any, "measureLoudnorm").mockResolvedValueOnce({ inputI: -14.0, inputTp: -1.5 });
    vi.spyOn(verifier as any, "verifySafeArea").mockResolvedValueOnce(undefined);
    vi.spyOn(verifier as any, "decodeSmoke").mockResolvedValueOnce(undefined);

    try {
      const result = await verifier.verify(makeRequest(GOOD_FIXTURE, 4.166667));
      expect(result.status).toBe("PASS");
      expect(result.checks).toContain("G11_SAMPLE_EXACT");
    } finally {
      probeSpy.mockRestore();
    }
  });

  it("rejects G11 when sample deficit exceeds 1024 samples even if G8 drift < 33.3ms", async () => {
    const verifier = new RenderArtifactVerifier();
    const probeSpy = vi.spyOn(verifier as any, "ffprobe").mockResolvedValueOnce({
      streams: [
        {
          codec_type: "video",
          codec_name: "h264",
          width: 1080,
          height: 1920,
          r_frame_rate: "30/1",
          pix_fmt: "yuv420p",
          color_space: "bt709",
          color_transfer: "bt709",
          color_primaries: "bt709",
          color_range: "tv",
          duration: "4.166667",
          nb_read_frames: "125",
        },
        {
          codec_type: "audio",
          codec_name: "aac",
          sample_rate: "48000",
          channels: 2,
          time_base: "1/48000",
          duration_ts: 198464,
          duration: "4.134667",
        },
      ],
      format: { format_name: "mov,mp4", duration: "4.166667" },
    });
    vi.spyOn(verifier as any, "verifyFaststart").mockResolvedValueOnce(undefined);

    try {
      const result = await verifier.verify(makeRequest(GOOD_FIXTURE, 4.166667));
      expect(result.status).toBe("FAIL");
      expect(result.failureReason).toMatch(/G11 sample-exactness mismatch/i);
    } finally {
      probeSpy.mockRestore();
    }
  });
});
