import fs from "fs";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../core/fabric/LockedTemplateRenderer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../core/fabric/LockedTemplateRenderer")>();
  return {
    ...actual,
    renderLockedTemplateFrames: vi.fn(async (_kind: unknown, requests: Array<{ outputPath: string }>) =>
      requests.map((request) => request.outputPath),
    ),
  };
});

import {
  buildControlPlaneManifest,
  buildCountdownSequence,
  materializeLockedTemplateManifest,
} from "../core/fabric/ControlPlaneRenderBridge";
import { renderLockedTemplateFrames } from "../core/fabric/LockedTemplateRenderer";

const renderIntent: any = {
  resolution: { width: 1080, height: 1920 },
  fps: 30,
  durationSeconds: 9,
  tracks: { audioTracks: [] },
};

describe("countdown frame materialization", () => {
  const originalEnv = { ...process.env };
  const jobId = "job-countdown-test";
  const layerDir = path.join(process.cwd(), "data", "renders", "layers", jobId);

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.clearAllMocks();
    fs.rmSync(layerDir, { recursive: true, force: true });
  });

  it("emits descending countdown frames whose durations sum to the scene duration", () => {
    const five = buildCountdownSequence(5);
    expect(five.map((step) => step.value)).toEqual([5, 4, 3, 2, 1]);
    expect(five.every((step) => step.durationSeconds === 1)).toBe(true);
    expect(five.reduce((sum, step) => sum + step.durationSeconds, 0)).toBeCloseTo(5, 6);

    const threeHalf = buildCountdownSequence(3.5);
    expect(threeHalf.map((step) => step.value)).toEqual([4, 3, 2, 1]);
    expect(threeHalf.reduce((sum, step) => sum + step.durationSeconds, 0)).toBeCloseTo(3.5, 6);
    expect(threeHalf.reduce((sum, step) => sum + Math.round(step.durationSeconds * 30), 0)).toBe(105);
  });

  it("expands COUNTDOWN into distinct 5..1 frames while preserving audio offsets and total duration", async () => {
    process.env.CHROMIUM_PATH = process.execPath;
    delete process.env.SF_LOCKED_TEMPLATES;
    const sceneProps = { question: "Q?", options: ["A", "B", "C", "D"], correctIndex: 0 };
    const manifest = buildControlPlaneManifest({
      jobId,
      renderIntent,
      localRenderIntent: {
        project_id: "proj_countdown",
        output_path: "/tmp/out.mp4",
        scenes: [
          {
            scene_id: "quiz_q1_card",
            duration_seconds: 2,
            imageUrl: "https://img.example/q1.jpg",
            shots: [{ recipe_id: "QUESTION_CARD", props: sceneProps }],
            audio_track: { audio_path: "/tmp/voice.wav", source_in_seconds: 0 },
          },
          {
            scene_id: "quiz_q1_countdown",
            duration_seconds: 5,
            imageUrl: "https://img.example/q1.jpg",
            shots: [{ recipe_id: "COUNTDOWN", props: sceneProps }],
            audio_track: { audio_path: "/tmp/voice.wav", source_in_seconds: 2 },
          },
          {
            scene_id: "quiz_q1_reveal",
            duration_seconds: 2,
            imageUrl: "https://img.example/q1.jpg",
            shots: [{ recipe_id: "ANSWER_REVEAL", props: { ...sceneProps, explanation: "A" } }],
            audio_track: { audio_path: "/tmp/voice.wav", source_in_seconds: 7 },
          },
        ],
      } as any,
    });

    const materialized = await materializeLockedTemplateManifest(manifest);

    expect(materialized.scenes.map((scene) => scene.scene_id)).toEqual([
      "quiz_q1_card",
      "quiz_q1_countdown_cd5",
      "quiz_q1_countdown_cd4",
      "quiz_q1_countdown_cd3",
      "quiz_q1_countdown_cd2",
      "quiz_q1_countdown_cd1",
      "quiz_q1_reveal",
    ]);
    const countdownScenes = materialized.scenes.slice(1, 6);
    expect(countdownScenes.every((scene) => scene.duration_seconds === 1)).toBe(true);
    expect(countdownScenes.reduce((sum, scene) => sum + Number(scene.duration_seconds), 0)).toBeCloseTo(5, 6);
    expect(countdownScenes.map((scene) => scene.audio_track?.source_in_seconds)).toEqual([2, 3, 4, 5, 6]);
    expect(new Set(materialized.scenes.map((scene) => scene.imageUrl)).size).toBe(7);
    expect(materialized.localRenderIntent?.scenes).toEqual(materialized.scenes);

    const requests = vi.mocked(renderLockedTemplateFrames).mock.calls.at(-1)?.[1] as any[];
    expect(requests.slice(1, 6).map((request) => request.state.countdownValue)).toEqual([5, 4, 3, 2, 1]);
    expect(requests.slice(1, 6).every((request) => request.state.countdownMax === 5)).toBe(true);
  });
});
