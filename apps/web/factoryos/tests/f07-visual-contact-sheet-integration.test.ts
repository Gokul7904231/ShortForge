import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { runJudgeMock } = vi.hoisted(() => ({
  runJudgeMock: vi.fn(),
}));

vi.mock("../core/verification/F07VisualContactSheetJudge", () => ({
  runF07VisualContactSheetJudge: runJudgeMock,
}));

import { VerificationEngine, type MediaProbeMeasurements } from "../core/verification/VerificationEngine";

const PERFECT_MEASUREMENTS: MediaProbeMeasurements = {
  fileExists: true,
  byteLength: 20480,
  hasFtypBox: true,
  decodeSmokePassed: true,
  width: 1080,
  height: 1920,
  videoCodec: "h264",
  audioCodec: "aac",
  videoDuration: 5,
  audioDuration: 5,
  syncDriftMs: 0,
  pixelFormat: "yuv420p",
  fps: 30,
  bitrateKbps: 1000,
  streamCount: 2,
  audioSampleRate: 48000,
  audioChannels: 2,
};

describe("F07 visual contact-sheet judge integration", () => {
  let videoPath = "";
  let probeSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    runJudgeMock.mockReset();
    videoPath = path.join(process.cwd(), `f07-visual-judge-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`);
    fs.writeFileSync(videoPath, Buffer.alloc(2048, 1));
    probeSpy = vi
      .spyOn(VerificationEngine, "probeMediaFile")
      .mockResolvedValue({ ...PERFECT_MEASUREMENTS });
  });

  afterEach(() => {
    probeSpy.mockRestore();
    if (fs.existsSync(videoPath)) fs.rmSync(videoPath, { force: true });
  });

  it("records SKIPPED_UNCONFIGURED truthfully without failing F07 when VLM key is absent", async () => {
    runJudgeMock.mockResolvedValue({
      visualJudgeStatus: "SKIPPED_UNCONFIGURED",
      score: null,
      textLegible: null,
      noBlankOrCorruptFrames: null,
      topicRelevantVisuals: null,
      cleanCaptionZone: null,
      defects: ["VLM_KEY_UNCONFIGURED"],
    });

    const report = await VerificationEngine.auditMediaArtifact({
      jobId: "job-visual-skip",
      videoUrl: videoPath,
      scriptText: "Black holes bend light around their event horizon.",
      sceneCount: 3,
    });

    expect(runJudgeMock).toHaveBeenCalledTimes(1);
    expect(runJudgeMock.mock.calls[0][0].videoPath).toBe(videoPath);
    expect(report.verified).toBe(true);
    expect(report.overallStatus).toBe("PASSED");
    expect(report.visualJudgeStatus).toBe("SKIPPED_UNCONFIGURED");
    expect(report.artifactQuarantined).toBe(false);
  });

  it.each([
    ["illegible text", { textLegible: false, noBlankOrCorruptFrames: true, score: 85 }],
    ["blank/corrupt frames", { textLegible: true, noBlankOrCorruptFrames: false, score: 90 }],
    ["low score", { textLegible: true, noBlankOrCorruptFrames: true, score: 59 }],
  ])("fails F07 and quarantines artifact on critical visual defect: %s", async (_label, visual) => {
    runJudgeMock.mockResolvedValue({
      visualJudgeStatus: "FAIL",
      score: visual.score,
      textLegible: visual.textLegible,
      noBlankOrCorruptFrames: visual.noBlankOrCorruptFrames,
      topicRelevantVisuals: false,
      cleanCaptionZone: true,
      defects: ["CRITICAL_VISUAL_DEFECT"],
    });

    const report = await VerificationEngine.auditMediaArtifact({
      jobId: "job-visual-fail",
      videoUrl: videoPath,
      scriptText: "Black holes bend light around their event horizon.",
      sceneCount: 3,
    });

    expect(report.verified).toBe(false);
    expect(report.passed).toBe(false);
    expect(report.overallStatus).toBe("FAILED");
    expect(report.overallScore).toBe(0);
    expect(report.visualJudgeStatus).toBe("FAIL");
    expect(report.artifactQuarantined).toBe(true);
    expect(report.failures.some((f) => /F07 visual contact-sheet judge/i.test(f))).toBe(true);
  });

  it("does not invoke the judge when no physical MP4 path is available", async () => {
    const report = await VerificationEngine.auditMediaArtifact({
      jobId: "job-visual-nofile",
      videoUrl: "",
      scriptText: "Black holes bend light around their event horizon.",
      sceneCount: 1,
    });

    expect(runJudgeMock).not.toHaveBeenCalled();
    expect(report.visualJudgeStatus).toBeNull();
    expect(report.artifactQuarantined).toBe(false);
  });
});
