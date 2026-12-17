import { describe, it, expect, beforeEach, vi } from "vitest";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { NextRequest } from "next/server";

import {
  RenderFabric,
  resolveCanonicalV2Template,
  CANONICAL_BRAND_LOGO_PATH,
} from "../core/fabric/RenderFabric";
import type { RenderIntent } from "../core/contracts/RenderIntentContracts";
import { ComputePool } from "../core/compute/pool/ComputePool";
import { InstaBoxFleetRegistry } from "../core/compute/instabox/InstaBoxFleetRegistry";
import { isAllowedInstaBoxWorkerNode } from "../core/compute/instabox/InstaBoxContracts";
import type { ComputeJob } from "../core/compute/contracts/ComputeContracts";

// Mock RenderArtifactVerifier and S3ObjectVerifier / CAS resolution for deterministic F07 gate tests
const mockVerify = vi.fn();
vi.mock("@/factoryos/core/fabric/verification/RenderArtifactVerifier", () => ({
  RenderArtifactVerifier: class {
    verify = mockVerify;
  },
}));

vi.mock("@/lib/auth/auth", () => ({
  verifySession: vi.fn(),
  verifyWritePermission: vi.fn(),
}));

vi.mock("@/lib/quota/quota-service", () => ({
  getUserQuota: vi.fn().mockResolvedValue({ isUnlimited: false, isExceeded: false, totalUsed: 0, limit: 10 }),
}));

vi.mock("@/lib/firebase-admin", () => ({
  db: null,
}));

vi.mock("@/lib/core/EngineRegistry", () => ({
  EngineRegistry: {
    getEngine: vi.fn().mockResolvedValue(null),
  },
}));

function makeIntent(compositionType: string): RenderIntent {
  return {
    intentId: `intent_${compositionType}`,
    jobId: `job_${compositionType}`,
    missionId: `mis_${compositionType}`,
    compositionType: compositionType as any,
    resolution: { width: 1080, height: 1920 },
    fps: 30,
    durationSeconds: 45,
    tracks: {
      audioTracks: [],
      visualAssets: [],
      captions: [{ text: "Test caption", startMs: 0, endMs: 1000 }],
    },
    constraints: {
      hardwareAccel: false,
      timeoutSeconds: 180,
    },
    createdAt: Date.now(),
  };
}

describe("InstaBox V2 Template & F07 Quarantine-to-Promote Wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INSTABOX_WORKER_SECRET = "test_secret_instabox_v2_wiring_987654";
    process.env.INSTABOX_WORKER_SECRET_BOX2 = "test_secret_instabox_v2_wiring_987654";
    process.env.INSTABOX_WORKER_SECRET_BOX3 = "test_secret_instabox_v2_wiring_987654";
    InstaBoxFleetRegistry.resetInstanceForTesting();
    delete process.env.SHORTFORGE_ENABLE_EXPERIMENTAL_ENGINES;
  });

  it("maps Quiz, Facts, and History to locked V2 templates with html_chromium backend", () => {
    expect(resolveCanonicalV2Template("quiz")).toEqual({
      templateId: "quiz.universal.cinematic.v2",
      backend: "html_chromium",
      brandLogoPath: CANONICAL_BRAND_LOGO_PATH,
    });
    expect(resolveCanonicalV2Template("facts")).toEqual({
      templateId: "facts.editorial.v2",
      backend: "html_chromium",
      brandLogoPath: CANONICAL_BRAND_LOGO_PATH,
    });
    expect(resolveCanonicalV2Template("history")).toEqual({
      templateId: "history.editorial.v2",
      backend: "html_chromium",
      brandLogoPath: CANONICAL_BRAND_LOGO_PATH,
    });
    expect(resolveCanonicalV2Template("motivation")).toBeUndefined();

    const fabric = new RenderFabric();
    const quizLocal = fabric.normalizeLocalRenderIntent(makeIntent("QUIZ"));
    expect(quizLocal.scenes[0].template_id).toBe("quiz.universal.cinematic.v2");
    expect((quizLocal.metadata as any).backend).toBe("html_chromium");
    expect((quizLocal.metadata as any).brand_logo_path).toBe(CANONICAL_BRAND_LOGO_PATH);

    const factsLocal = fabric.normalizeLocalRenderIntent(makeIntent("FACTS"));
    expect(factsLocal.scenes[0].template_id).toBe("facts.editorial.v2");
    expect((factsLocal.metadata as any).backend).toBe("html_chromium");

    const historyLocal = fabric.normalizeLocalRenderIntent(makeIntent("HISTORY"));
    expect(historyLocal.scenes[0].template_id).toBe("history.editorial.v2");
    expect((historyLocal.metadata as any).backend).toBe("html_chromium");
  });

  it("gates frozen engines behind ADMIN / EXPERIMENTAL access in /api/generate-video", async () => {
    const { verifySession } = await import("@/lib/auth/auth");
    const { EngineRegistry } = await import("@/lib/core/EngineRegistry");
    const { POST } = await import("@/app/api/generate-video/route");

    (verifySession as any).mockResolvedValue({
      user: { uid: "user_1", role: "USER" },
    });

    const userReq = new NextRequest("http://localhost/api/generate-video", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: "Morning grind", engineId: "motivation" }),
    });
    const userRes = await POST(userReq);
    expect(userRes.status).toBe(403);
    const userJson = await userRes.json();
    expect(userJson.code).toBe("ENGINE_EXPERIMENTAL_GATED");

    // Admin request is permitted past the experimental gate (reaches EngineRegistry check)
    (verifySession as any).mockResolvedValue({
      user: { uid: "admin_1", role: "ADMIN" },
    });
    (EngineRegistry.getEngine as any).mockResolvedValueOnce(null);

    const adminReq = new NextRequest("http://localhost/api/generate-video", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: "Morning grind", engineId: "motivation" }),
    });
    const adminRes = await POST(adminReq);
    expect(adminRes.status).toBe(422);
    const adminJson = await adminRes.json();
    expect(adminJson.code).toBe("ENGINE_NOT_FOUND");
  });

  it("enforces F07 Quarantine -> Promote on /api/rendering/instabox/callback", async () => {
    const { POST: callbackHandler } = await import("@/app/api/rendering/instabox/callback/route");
    const registry = InstaBoxFleetRegistry.resetInstanceForTesting();

    registry.recordHeartbeat({
      workerId: "instabox-box2",
      nodeId: "box2",
      status: "HEALTHY",
      metrics: {
        cpuCores: 4,
        cpuUsagePercent: 10,
        memoryTotalMb: 7980,
        memoryAvailableMb: 6000,
        diskTotalMb: 50000,
        diskAvailableMb: 40000,
        operatingSystem: "Debian 13.7",
        activeJobs: 0,
        chromium_ready: true,
      },
    });

    const tmpMp4 = path.join(os.tmpdir(), `v2_cb_test_${Date.now()}.mp4`);
    const payloadBytes = Buffer.from("fake-mp4-bytes-for-cas-digest");
    fs.writeFileSync(tmpMp4, payloadBytes);
    const sha = crypto.createHash("sha256").update(payloadBytes).digest("hex");

    const { ContentAddressedStore } = await import("@/factoryos/core/compute/cas/ContentAddressedStore");
    const cas = new ContentAddressedStore();
    const stored = await cas.putFile(tmpMp4);

    try {
      const makeJob = (id: string): ComputeJob => ({
        jobId: id,
        factoryExecutionId: `exec_${id}`,
        missionId: `mis_${id}`,
        workloadType: "RENDER",
        manifest: { backend: "html_chromium", template_id: "quiz.universal.cinematic.v2" },
        inputArtifacts: { bundleId: `b_${id}`, artifacts: [], createdTimestamp: Date.now() },
        requirements: { workloadType: "RENDER", gpuRequired: false, chromiumRequired: true },
        priority: "HIGH",
        timeoutMs: 60000,
        createdAt: Date.now(),
      });

      // 1. Mock F07 FAIL -> REJECTED_BY_F07 (422), videoUrl omitted/null
      mockVerify.mockResolvedValueOnce({
        status: "FAIL",
        failureReason: "G12 safe-area violation at t=0.20s",
      });

      const failJob = makeJob(`job-f07-fail-${Date.now()}`);
      registry.dispatchJobToNode("box2", failJob).catch(() => {});
      const failClaim = registry.claimJob("instabox-box2");
      expect(failClaim.claimed).toBe(true);

      const failReq = new NextRequest("http://localhost/api/rendering/instabox/callback", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.INSTABOX_WORKER_SECRET}`,
        },
        body: JSON.stringify({
          workerId: "instabox-box2",
          executionToken: failClaim.executionToken,
          jobId: failJob.jobId,
          attemptId: 1,
          status: "RENDER_SUCCEEDED",
          casUri: stored.uri,
          sha256Proof: sha,
          byteLength: payloadBytes.byteLength,
          metrics: {
            lufs: -14.0,
            dbtp: -1.5,
            driftMs: 2.0,
            frameCount: 1500,
            durationSec: 50.0,
            faststart: true,
          },
        }),
      });
      const failRes = await callbackHandler(failReq);
      expect(failRes.status).toBe(422);
      const failJson = await failRes.json();
      expect(failJson.status).toBe("REJECTED_BY_F07");
      expect(failJson.videoUrl).toBeUndefined();

      // 2. Mock F07 PASS -> COMPLETED (200) with videoUrl & f07Receipt
      mockVerify.mockResolvedValueOnce({
        status: "PASS",
        checks: ["G1_GEOMETRY", "G6_LOUDNESS", "G7_TRUE_PEAK", "G12_SAFE_AREA"],
      });

      const passJob = makeJob(`job-f07-pass-${Date.now()}`);
      registry.dispatchJobToNode("box2", passJob).catch(() => {});
      const passClaim = registry.claimJob("instabox-box2");
      expect(passClaim.claimed).toBe(true);

      const passReq = new NextRequest("http://localhost/api/rendering/instabox/callback", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.INSTABOX_WORKER_SECRET}`,
        },
        body: JSON.stringify({
          workerId: "instabox-box2",
          executionToken: passClaim.executionToken,
          jobId: passJob.jobId,
          attemptId: 1,
          status: "RENDER_SUCCEEDED",
          casUri: stored.uri,
          sha256Proof: sha,
          byteLength: payloadBytes.byteLength,
          metrics: {
            lufs: -14.0,
            dbtp: -1.5,
            driftMs: 2.0,
            frameCount: 1500,
            durationSec: 50.0,
            faststart: true,
          },
        }),
      });
      const passRes = await callbackHandler(passReq);
      expect(passRes.status).toBe(200);
      const passJson = await passRes.json();
      expect(passJson.status).toBe("COMPLETED");
      expect(passJson.videoUrl).toBe(stored.uri);
      expect(passJson.f07Receipt?.status).toBe("PASS");
    } finally {
      if (fs.existsSync(tmpMp4)) fs.unlinkSync(tmpMp4);
    }
  });

  it("ComputePool admits box2 with chromium_ready=true and rejects box1, box9, or chromium_ready=false", async () => {
    expect(isAllowedInstaBoxWorkerNode("box1")).toBe(false);
    expect(isAllowedInstaBoxWorkerNode("box9")).toBe(false);
    expect(isAllowedInstaBoxWorkerNode("box2")).toBe(true);

    const registry = InstaBoxFleetRegistry.resetInstanceForTesting();
    registry.recordHeartbeat({
      workerId: "instabox-box2",
      nodeId: "box2",
      status: "HEALTHY",
      metrics: {
        cpuCores: 4,
        cpuUsagePercent: 5,
        memoryTotalMb: 7980,
        memoryAvailableMb: 7000,
        diskTotalMb: 50000,
        diskAvailableMb: 40000,
        operatingSystem: "Debian 13.7",
        activeJobs: 0,
        chromium_ready: true,
      },
    });
    registry.recordHeartbeat({
      workerId: "instabox-box3",
      nodeId: "box3",
      status: "HEALTHY",
      metrics: {
        cpuCores: 4,
        cpuUsagePercent: 5,
        memoryTotalMb: 7980,
        memoryAvailableMb: 7000,
        diskTotalMb: 50000,
        diskAvailableMb: 40000,
        operatingSystem: "Debian 13.7",
        activeJobs: 0,
        chromium_ready: false,
      },
    });

    const pool = new ComputePool();
    for (const provider of registry.getAllNodeProviders()) {
      pool.registerProvider(provider, "INSTABOX");
    }

    const chromiumJob: ComputeJob = {
      jobId: "job-chromium-pool",
      factoryExecutionId: "exec-chromium-pool",
      missionId: "mis-chromium-pool",
      workloadType: "RENDER",
      manifest: { backend: "html_chromium" },
      inputArtifacts: { bundleId: "b1", artifacts: [], createdTimestamp: Date.now() },
      requirements: { workloadType: "RENDER", gpuRequired: false, chromiumRequired: true },
      priority: "HIGH",
      timeoutMs: 60000,
      createdAt: Date.now(),
    };

    const eligible = await pool.getEligibleWorkers(chromiumJob);
    const eligibleIds = eligible.map((c) => c.worker.workerId);
    expect(eligibleIds).toContain("instabox-box2");
    expect(eligibleIds).not.toContain("instabox-box3");
    expect(eligibleIds).not.toContain("instabox-box1");
    expect(eligibleIds).not.toContain("instabox-box9");
  });

  it("populates https:// scene backgrounds on html_chromium intents and rejects missing or relative /api/images/ URLs", async () => {
    const fabric = new RenderFabric();
    const withHttps = makeIntent("HISTORY_SHORTS");
    withHttps.tracks.visualAssets = [
      {
        id: "asset_0",
        type: "IMAGE",
        src: "https://upload.wikimedia.org/wikipedia/commons/9/98/Aldrin_Apollo_11_original.jpg",
        startSeconds: 0,
        durationSeconds: 5,
        zIndex: 1,
      },
    ];
    const normalized = fabric.normalizeLocalRenderIntent(withHttps);
    expect(normalized.scenes[0].template_id).toBe("history.editorial.v2");
    expect(normalized.scenes[0].background?.value).toBe(
      "https://upload.wikimedia.org/wikipedia/commons/9/98/Aldrin_Apollo_11_original.jpg",
    );
    expect(normalized.scenes[0].shots[0].props?.background_image).toBe(
      "https://upload.wikimedia.org/wikipedia/commons/9/98/Aldrin_Apollo_11_original.jpg",
    );

    const missingBg = makeIntent("QUIZ_SHORTS");
    await expect(fabric.executeRender(missingBg)).rejects.toThrow(/missing reachable https:\/\/ background image URL/i);

    const relativeBg = makeIntent("FACTS_SHORTS");
    relativeBg.tracks.visualAssets = [
      { id: "asset_0", type: "IMAGE", src: "/api/images/job_dead_0.jpg", startSeconds: 0, durationSeconds: 5, zIndex: 1 },
    ];
    await expect(fabric.executeRender(relativeBg)).rejects.toThrow(/missing reachable https:\/\/ background image URL/i);
  });
});
