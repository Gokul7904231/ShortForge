import fs from "fs";
import path from "path";
import crypto from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildControlPlaneManifest,
  controlPlaneJobToRenderResult,
  executeControlPlaneRender,
  materializeControlPlaneRenderVideo,
  type ControlPlaneRenderJob,
} from "../core/fabric/ControlPlaneRenderBridge";
import { ArtifactResolver } from "../core/rendering/ArtifactResolver";
import { AgentTelemetryStore } from "../core/observability/AgentTelemetryStore";

const renderIntent: any = {
  intentId: "intent_test",
  jobId: "job-cp-1",
  missionId: "mission-1",
  durationSeconds: 2,
  fps: 30,
  resolution: { width: 1080, height: 1920 },
  tracks: { audioTracks: [], visualAssets: [], captions: [] },
};

function completedJob(overrides: Partial<ControlPlaneRenderJob> = {}): ControlPlaneRenderJob {
  return {
    jobId: "job-cp-1",
    status: "completed",
    progress: 100,
    outputPath: "/var/lib/shortforge-server/renders/job-cp-1/out.mp4",
    byteLength: 123456,
    durationSeconds: 2,
    telemetry: {
      sha256: "a".repeat(64),
      f07_verdict: "PASS",
      av_drift_ms: 4,
      merkle_cache_hits: 1,
      dirty_shards: 1,
      active_workers: ["instabox-box2"],
      f07_receipt: { content_sha256: "a".repeat(64), key_id: "local" },
    },
    ...overrides,
  };
}

describe("control plane render bridge", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.unstubAllGlobals();
  });

  it("builds canonical manifest from localRenderIntent scenes and audio", () => {
    const manifest = buildControlPlaneManifest({
      jobId: "job-cp-1",
      renderIntent,
      localRenderIntent: {
        project_id: "proj_1",
        title: "Test",
        output_path: "/tmp/out.mp4",
        output: { width: 1080, height: 1920, fps: 30 },
        scenes: [
          {
            scene_id: "scene_01",
            duration_seconds: 2,
            audio_track: { audio_path: "/tmp/voice.wav" },
          },
        ],
      } as any,
      timingLedger: { totalVideoDurationMs: 2000, segments: {} },
      audioPath: "/tmp/voice.wav",
    });
    expect(manifest.schemaVersion).toBe("1.0");
    expect(manifest.jobId).toBe("job-cp-1");
    expect(manifest.scenes).toHaveLength(1);
    expect(manifest.scenes[0].scene_id).toBe("scene_01");
    expect(manifest.audio?.path).toBe("/tmp/voice.wav");
    expect(manifest.consumedAudioPath).toBe("/tmp/voice.wav");
    expect(manifest.localRenderIntent?.scenes[0].scene_id).toBe("scene_01");
    expect(manifest.timingLedger).toBeDefined();
    expect(manifest.durationSeconds).toBe(2);
  });

  it("fails closed when job is not completed or lacks PASS F07 verdict", () => {
    expect(() =>
      controlPlaneJobToRenderResult({
        job: completedJob({ status: "failed", error: "verify failed" }),
        renderIntent,
        executionId: "exec-1",
        startedAtMs: Date.now(),
      }),
    ).toThrow(/did not complete/);

    expect(() =>
      controlPlaneJobToRenderResult({
        job: completedJob({ telemetry: { ...completedJob().telemetry, f07_verdict: "FAIL" } }),
        renderIntent,
        executionId: "exec-1",
        startedAtMs: Date.now(),
      }),
    ).toThrow(/F07 verdict/);
  });

  it("maps completed verified job to RenderFabric-compatible result", () => {
    const res = controlPlaneJobToRenderResult({
      job: completedJob(),
      renderIntent,
      executionId: "exec-1",
      startedAtMs: Date.now() - 50,
    });
    expect(res.success).toBe(true);
    expect(res.artifact?.sha256).toBe("a".repeat(64));
    expect(res.artifact?.location).toEqual({
      kind: "LOCAL",
      path: "/var/lib/shortforge-server/renders/job-cp-1/out.mp4",
    });
    expect(res.receipt.artifactVerification?.status).toBe("PASS");
    expect(res.receipt.sha256Proof).toBe("a".repeat(64));
    expect(res.loopReceipt.termination).toBe("COMPLETED");
  });

  it("wakes fleet, sends bearer auth, and polls progress to completion", async () => {
    process.env.SF_CONTROL_PLANE_URL = "http://127.0.0.1:8090";
    process.env.SF_CONTROL_PLANE_TOKEN = "test-token";

    const calls: Array<{ url: string; auth: string | null; body?: string }> = [];
    let pollCount = 0;
    const fetchMock = vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      calls.push({
        url,
        auth: init?.headers?.Authorization ?? null,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (url.endsWith("/api/v1/xray")) {
        return new Response(JSON.stringify({ activeWorkers: ["instabox-box2"] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/render") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ jobId: "job-cp-1", status: "queued", progress: 0 }),
          { status: 202 },
        );
      }
      if (url.endsWith("/api/v1/render/job-cp-1")) {
        pollCount += 1;
        return new Response(
          JSON.stringify(
            pollCount === 1
              ? { jobId: "job-cp-1", status: "rendering", progress: 40 }
              : completedJob(),
          ),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const updates: string[] = [];
    const manifest = buildControlPlaneManifest({
      jobId: "job-cp-1",
      renderIntent,
      localRenderIntent: {
        project_id: "proj_1",
        output_path: "/tmp/out.mp4",
        scenes: [{ scene_id: "scene_01", duration_seconds: 2, audio_track: { audio_path: "/tmp/v.wav" } }],
      } as any,
    });
    const job = await executeControlPlaneRender(manifest, {
      pollIntervalMs: 5,
      onUpdate: (j) => {
        updates.push(j.status);
      },
    });
    expect(job.status).toBe("completed");
    expect(updates).toEqual(["queued", "rendering", "completed"]);
    expect(calls[0].url).toBe("http://127.0.0.1:8090/api/v1/xray");
    const post = calls.find((c) => c.url.endsWith("/api/v1/render") && c.auth === "Bearer test-token");
    expect(post).toBeDefined();
    const postedBody = JSON.parse(post!.body || "{}");
    expect(postedBody.schemaVersion).toBe("1.0");
    expect(postedBody.jobId).toBe("job-cp-1");
    const poll = calls.find((c) => c.url.endsWith("/api/v1/render/job-cp-1"));
    expect(poll?.auth).toBe("Bearer test-token");
  });

  it("rejects unknown manifest fields at t=0ms before any HTTP call and records MANIFEST_SCHEMA_REJECTED", async () => {
    process.env.SF_CONTROL_PLANE_URL = "http://127.0.0.1:8090";
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const jobId = `job-invalid-${Date.now()}`;
    const valid = buildControlPlaneManifest({
      jobId,
      renderIntent,
      localRenderIntent: {
        project_id: "proj_1",
        output_path: "/tmp/out.mp4",
        scenes: [
          { scene_id: "scene_01", duration_seconds: 2, audio_track: { audio_path: "/tmp/v.wav" } },
        ],
      } as any,
    });
    const invalid = { ...valid, rogueField: true } as any;
    vi.useFakeTimers();
    try {
      const started = Date.now();
      await expect(executeControlPlaneRender(invalid)).rejects.toThrow(/MANIFEST_SCHEMA_REJECTED/);
      expect(Date.now() - started).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    const failedRun = AgentTelemetryStore.getInstance()
      .getRunsForAgent("F06-render-dispatch", 100)
      .find((r) => r.jobId === jobId && r.status === "FAILED");
    expect(failedRun?.error?.errorCode).toBe("MANIFEST_SCHEMA_REJECTED");
  });

  it("materializes completed Go MP4 into approved storage and passes ArtifactResolver", async () => {
    process.env.SF_CONTROL_PLANE_TOKEN = "test-token";
    const payload = Buffer.from("fake-valid-mp4-bytes-for-sha-check");
    const expectedSha = crypto.createHash("sha256").update(payload).digest("hex");
    const approvedBase = path.join(process.cwd(), "data", "renders");
    const jobId = `job-mat-${Date.now()}`;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: any) => {
        expect(url).toBe(`http://127.0.0.1:8090/api/v1/render/${jobId}/video`);
        expect(init?.headers?.Authorization).toBe("Bearer test-token");
        return new Response(payload, { status: 200 });
      }),
    );

    try {
      const mat = await materializeControlPlaneRenderVideo({
        jobId,
        expectedSha256: expectedSha,
        url: "http://127.0.0.1:8090",
        baseDir: approvedBase,
      });
      expect(mat.byteLength).toBe(payload.byteLength);
      expect(mat.sha256).toBe(expectedSha);

      const resolved = await new ArtifactResolver().resolve({
        jobId,
        sha256: expectedSha,
        location: { kind: "LOCAL", path: mat.localPath },
      } as any);
      expect(resolved.verifiedSha256).toBe(expectedSha);
      expect(resolved.byteLength).toBe(payload.byteLength);
    } finally {
      fs.rmSync(path.join(approvedBase, jobId), { recursive: true, force: true });
    }
  });

  it("rejects traversal and unapproved paths in ArtifactResolver", async () => {
    const resolver = new ArtifactResolver();
    await expect(
      resolver.resolve({
        jobId: "job-bad-1",
        location: { kind: "LOCAL", path: "../escape.mp4" },
      } as any),
    ).rejects.toThrow(/traversal/i);

    await expect(
      resolver.resolve({
        jobId: "job-bad-2",
        location: { kind: "LOCAL", path: "/var/lib/shortforge-server/renders/job-1/out.mp4" },
      } as any),
    ).rejects.toThrow(/does not exist|escapes approved storage boundaries/i);
  });

  it("rejects non-canonical job ids before any fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(
      materializeControlPlaneRenderVideo({
        jobId: "../escape",
        expectedSha256: "0".repeat(64),
        url: "http://127.0.0.1:8090",
      }),
    ).rejects.toThrow(/invalid jobId/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fails closed on sha256 mismatch", async () => {
    const jobId = `job-fail-${Date.now()}`;
    const approvedBase = path.join(process.cwd(), "data", "renders");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(Buffer.from("corrupt"), { status: 200 })),
    );
    await expect(
      materializeControlPlaneRenderVideo({
        jobId,
        expectedSha256: "0".repeat(64),
        url: "http://127.0.0.1:8090",
        baseDir: approvedBase,
      }),
    ).rejects.toThrow(/sha256 mismatch/i);
    expect(fs.existsSync(path.join(approvedBase, jobId, "out.mp4"))).toBe(false);
    fs.rmSync(path.join(approvedBase, jobId), { recursive: true, force: true });
  });

  it("inherits verified F03 visuals onto intro, countdown, and outro scenes and stays empty when none exist", () => {
    const baseIntent: any = {
      resolution: { width: 1080, height: 1920 },
      fps: 30,
      durationSeconds: 15,
      tracks: { audioTracks: [] },
    };

    const manifest = buildControlPlaneManifest({
      jobId: "job-inherit-1",
      renderIntent: baseIntent,
      scenes: [
        { scene_id: "facts_intro", duration_seconds: 2 },
        { scene_id: "fact_1", duration_seconds: 5, imageUrl: "https://img.example/a.jpg" },
        { scene_id: "COUNTDOWN", duration_seconds: 2 },
        { scene_id: "fact_2", duration_seconds: 4, imageUrl: "https://img.example/b.jpg" },
        { scene_id: "facts_outro", duration_seconds: 2 },
      ],
    });
    expect(manifest.scenes[0].imageUrl).toBe("https://img.example/a.jpg");
    expect(manifest.scenes[1].imageUrl).toBe("https://img.example/a.jpg");
    expect(manifest.scenes[2].imageUrl).toBe("https://img.example/a.jpg");
    expect(manifest.scenes[3].imageUrl).toBe("https://img.example/b.jpg");
    expect(manifest.scenes[4].imageUrl).toBe("https://img.example/b.jpg");

    const imageless = buildControlPlaneManifest({
      jobId: "job-inherit-empty",
      renderIntent: baseIntent,
      scenes: [
        { scene_id: "facts_intro", duration_seconds: 2 },
        { scene_id: "facts_outro", duration_seconds: 2 },
      ],
    });
    expect(imageless.scenes[0].imageUrl).toBeUndefined();
    expect(imageless.scenes[1].imageUrl).toBeUndefined();
  });

  it("extracts runtime F05 background { kind: 'image', value } into imageUrl and inherits onto facts_intro", () => {
    const baseIntent: any = {
      resolution: { width: 1080, height: 1920 },
      fps: 30,
      durationSeconds: 15,
      tracks: { audioTracks: [] },
    };
    const manifest = buildControlPlaneManifest({
      jobId: "job-bg-value-1",
      renderIntent: baseIntent,
      scenes: [
        { scene_id: "facts_intro", duration_seconds: 2 },
        {
          scene_id: "fact_1",
          duration_seconds: 5,
          background: { kind: "image", value: "https://upload.wikimedia.org/example-fact1.jpg" },
        },
        { scene_id: "facts_outro", duration_seconds: 2 },
      ],
    });
    expect(manifest.scenes[0].imageUrl).toBe("https://upload.wikimedia.org/example-fact1.jpg");
    expect(manifest.scenes[1].imageUrl).toBe("https://upload.wikimedia.org/example-fact1.jpg");
    expect(manifest.scenes[2].imageUrl).toBe("https://upload.wikimedia.org/example-fact1.jpg");
  });

  it("renders quiz A-D option tiles from shots[0].props and omits narration-generated captionsAssUrl", () => {
    const baseIntent: any = {
      resolution: { width: 1080, height: 1920 },
      fps: 30,
      durationSeconds: 10,
      tracks: { audioTracks: [] },
    };
    const manifest = buildControlPlaneManifest({
      jobId: "job-quiz-options-test",
      renderIntent: baseIntent,
      scenes: [
        {
          scene_id: "quiz_q1_reveal",
          narration_text: "Which river flows directly through Paris?",
          duration_seconds: 5,
          imageUrl: "https://upload.wikimedia.org/paris.jpg",
          shots: [
            {
              id: "shot_0",
              recipe_id: "ANSWER_REVEAL",
              props: {
                question: "Which river flows through Paris?",
                options: ["Seine", "Rhine", "Loire", "Thames"],
                correctIndex: 0,
                explanation: "The Seine flows through central Paris.",
              },
            },
          ],
        },
      ],
    });
    expect(manifest.scenes[0].captionsAssUrl).toBeUndefined();
    expect(manifest.scenes[0].overlayUrl).toBeTruthy();
    expect(fs.existsSync(manifest.scenes[0].overlayUrl!)).toBe(true);
    expect(fs.statSync(manifest.scenes[0].overlayUrl!).size).toBeGreaterThan(1024);
    fs.rmSync(path.dirname(manifest.scenes[0].overlayUrl!), { recursive: true, force: true });
  });
});
