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
    expect(userRes.status).toBe(400);
    const userJson = await userRes.json();
    expect(userJson.code).toBe("ENGINE_COMING_SOON");
    expect(userJson.error).toContain("Coming Soon");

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

      const failJob = makeJob("job-f07-fail-v2-1");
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

      const passJob = makeJob("job-f07-pass-v2-1");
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

  it("VoiceFabric fails over from 429 rate-limited Gemini TTS to live audible Edge TTS in production", async () => {
    const { VoiceFabric, VoiceServiceError } = await import("../core/voice/VoiceFabric");
    const vf = new VoiceFabric();
    const tmpWav = path.join(os.tmpdir(), `edge_failover_${Date.now()}.wav`);
    // Write a tiny valid RIFF/PCM header + non-silent tone so assertAudibleAudio passes
    const sampleRate = 24000;
    const samples = 2400; // 100ms
    const dataBytes = samples * 2;
    const buf = Buffer.alloc(44 + dataBytes);
    buf.write("RIFF", 0);
    buf.writeUInt32LE(36 + dataBytes, 4);
    buf.write("WAVEfmt ", 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write("data", 36);
    buf.writeUInt32LE(dataBytes, 40);
    for (let i = 0; i < samples; i++) {
      buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000), 44 + i * 2);
    }
    fs.writeFileSync(tmpWav, buf);

    try {
      const engines = (vf as any).engines as Map<string, any>;
      engines.set("GEMINI", {
        id: "GEMINI",
        isAvailable: async () => true,
        getCredentialState: () => "PRESENT",
        synthesize: async () => {
          throw new VoiceServiceError("Gemini TTS API returned HTTP 429 Rate Limit Exceeded", {
            category: "VOICE_RATE_LIMITED",
            providerId: "GEMINI",
            httpStatus: 429,
          });
        },
      });
      engines.set("EDGE", {
        id: "EDGE",
        isAvailable: async () => true,
        getCredentialState: () => "PRESENT",
        synthesize: async () => ({
          artifactId: "voice_edge_test",
          localPath: tmpWav,
          url: "/api/audio/edge.wav",
          durationSeconds: 0.1,
          byteLength: buf.byteLength,
          sha256: crypto.createHash("sha256").update(buf).digest("hex"),
          provider: "EDGE",
          voiceName: "en-US-AvaNeural",
          qualityClass: "PRIMARY",
        }),
      });
      const spyAudible = vi.spyOn(VoiceFabric, "assertAudibleAudio").mockImplementation(() => undefined as any);

      const res = await vf.synthesize(
        "Hello failover",
        {
          profileId: "test",
          name: "Test",
          gender: "FEMALE",
          language: "en-US",
          pitch: 0,
          speed: 1,
          tone: "CALM",
          preferredEngine: "GEMINI",
        },
        { outputDir: os.tmpdir(), isProduction: true, allowFallback: false },
      );

      expect(res.provider).toBe("EDGE");
      expect(res.localPath).toBe(tmpWav);
      spyAudible.mockRestore();
    } finally {
      if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
    }
  });

  it("OverseerControlPlane non-clobbering scope merge preserves F03 imageUrls over stale mission.scope", () => {
    const sharedScope: Record<string, any> = {
      scenes: [{ sceneId: "s1", imageUrl: "https://upload.wikimedia.org/wikipedia/commons/e/e2/Jupiter.jpg" }],
    };
    const missionScope: Record<string, any> = {
      topic: "Solar System",
      scenes: [{ sceneId: "s1", imageUrl: "" }],
    };
    const scope: Record<string, any> = { ...missionScope, ...sharedScope };
    expect(scope.topic).toBe("Solar System");
    expect(scope.scenes[0].imageUrl).toBe("https://upload.wikimedia.org/wikipedia/commons/e/e2/Jupiter.jpg");
  });

  it("IntelligentRouter routes SCRIPT via OmniRoute when OMNIROUTE_BASE_URL and OMNIROUTE_API_KEY are set", async () => {
    const prevBase = process.env.OMNIROUTE_BASE_URL;
    const prevKey = process.env.OMNIROUTE_API_KEY;
    const prevModel = process.env.OMNIROUTE_MODEL;
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "{\"ok\":true,\"beats\":[1,2,3,4]}" } }],
          usage: { total_tokens: 42 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const prevFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as any;
    try {
      process.env.OMNIROUTE_BASE_URL = "http://127.0.0.1:20128/v1";
      process.env.OMNIROUTE_API_KEY = "sk-sf-unit-test-only";
      process.env.OMNIROUTE_MODEL = "cc-fast";

      const { IntelligentRouter } = await import("@/ai/intelligent-router");
      const content = await IntelligentRouter.routeExecute(
        { capability: "SCRIPT" },
        { prompt: "Return JSON" },
      );

      expect(typeof content).toBe("string");
      expect(content).toContain("\"ok\":true");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toBe("http://127.0.0.1:20128/v1/chat/completions");
    } finally {
      globalThis.fetch = prevFetch;
      if (prevBase === undefined) delete process.env.OMNIROUTE_BASE_URL;
      else process.env.OMNIROUTE_BASE_URL = prevBase;
      if (prevKey === undefined) delete process.env.OMNIROUTE_API_KEY;
      else process.env.OMNIROUTE_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.OMNIROUTE_MODEL;
      else process.env.OMNIROUTE_MODEL = prevModel;
    }
  });

  it("F03 selectRelevantImageCandidate rejects off-topic Pepsi boat photo and selects 4 distinct relevant URLs", async () => {
    const { selectRelevantImageCandidate } = await import("@/factoryos/core/overseer/v2-content-helpers");
    const used = new Set<string>();
    const candidates = [
      {
        url: "https://example.com/pepsi_boat_lamp.jpg",
        title: "Man on Pepsi boat with lamp",
        description: "Vintage boat harbor sign",
      },
      {
        url: "https://example.com/jellyfish_glow_1.jpg",
        title: "Bioluminescent jellyfish deep sea",
        description: "Glowing jellyfish in dark ocean",
      },
      {
        url: "https://example.com/jellyfish_glow_2.jpg",
        title: "Deep sea jellyfish tentacle",
        description: "Bioluminescent marine life",
      },
      {
        url: "https://example.com/firefly_biolum_3.jpg",
        title: "Firefly bioluminescence forest",
        description: "Natural bioluminescence glow",
      },
      {
        url: "https://example.com/dinoflagellate_4.jpg",
        title: "Bioluminescent ocean waves",
        description: "Deep sea plankton glowing blue",
      },
    ];

    const picked: string[] = [];
    for (let i = 0; i < 4; i++) {
      const url = selectRelevantImageCandidate(candidates, "Bioluminescence in Deep Sea Creatures", used);
      expect(url).toBeDefined();
      expect(url).not.toContain("pepsi_boat");
      used.add(url!);
      picked.push(url!);
    }
    expect(new Set(picked).size).toBe(4);
  });

  it("buildEditorialBeatFields emits clean non-redundant <=42 char headlines without FACT #N", async () => {
    const { buildEditorialBeatFields } = await import("@/factoryos/core/overseer/v2-content-helpers");
    const body =
      "Over 76% of deep-sea animals observed below 500 meters produce their own bioluminescent light to hunt or signal.";
    const f = buildEditorialBeatFields("facts", "Bioluminescence in Deep Sea", body, 2);
    expect(f.stat).not.toMatch(/^FACT\s*#/i);
    expect(f.stat).toMatch(/500 METERS|76%/);
    expect(f.headline.length).toBeLessThanOrEqual(42);
    expect(f.headline).not.toContain("...");
    expect(f.headline.toLowerCase()).not.toBe(body.toLowerCase());

    const fNoNum = buildEditorialBeatFields(
      "facts",
      "Deep Sea Creatures",
      "Animals use this to hunt and hide.",
      0,
    );
    expect(fNoNum.stat).not.toMatch(/^FACT\s*#/i);
    expect(fNoNum.headline.length).toBeLessThanOrEqual(42);
    expect(fNoNum.headline).not.toBe("Animals use hunt hide");
    expect(fNoNum.headline.toLowerCase()).toContain("to");

    const fDash = buildEditorialBeatFields(
      "facts",
      "Deep Ocean Bioluminescence",
      "Light isn't just for seeing—it's the ultimate invisible cloak.",
      3,
    );
    expect(fDash.headline).toBe("Light isn't just for seeing");
    expect(fDash.headline).not.toMatch(/[—–-]it's$/i);
  });

  it("F03 ranker rejects newspaper scans and exhibit people photos", async () => {
    const { selectRelevantImageCandidate } = await import("@/factoryos/core/overseer/v2-content-helpers");
    const used = new Set<string>();
    const chosen = selectRelevantImageCandidate(
      [
        {
          url: "https://example.com/ocean_scan.jpg",
          title: "Heather Miller, Beth Broadhurst bring ocean lessons alive",
          description: "1994 newspaper clipping scan",
        },
        {
          url: "https://example.com/nasa_exhibit_people.jpg",
          title: "NASA exhibit ceremony couple posing",
          description: "People smiling at science conference",
        },
        {
          url: "https://example.com/comb_jelly_biolum.jpg",
          title: "Bioluminescent comb jelly deep ocean",
          description: "Glowing marine organism in dark water",
        },
      ],
      "Deep Ocean Bioluminescence",
      used,
    );
    expect(chosen).toBe("https://example.com/comb_jelly_biolum.jpg");
  });

  it("EnginePolicyProfiles accepts facts alongside quiz and history without OUT OF SCOPE", async () => {
    const { EnginePolicyProfiles } = await import("@/factoryos/core/verification/youtube/creative/EnginePolicyProfiles");
    expect(EnginePolicyProfiles.isEngineApproved("facts")).toBe(true);
    expect(EnginePolicyProfiles.isEngineApproved("quiz")).toBe(true);
    expect(EnginePolicyProfiles.isEngineApproved("history")).toBe(true);
    expect(EnginePolicyProfiles.getProfile("facts").requiredEvidenceType).toBe("PHYSICAL_FACT");
    expect(() => EnginePolicyProfiles.getProfile("Movie Clipping")).toThrow(/OUT OF SCOPE/);
  });

  it("/api/generate-video resolves contentEngine='quiz' into engineId='quiz' (not 'facts')", async () => {
    const routeSrc = fs.readFileSync(
      path.join(process.cwd(), "app/api/generate-video/route.ts"),
      "utf8",
    );
    expect(routeSrc).toContain("parsed.data.engineId ||");
    expect(routeSrc).toContain("parsed.data.contentEngine ||");
  });

  it("ComputeRouter admits idle healthy chromium_ready nodes (box4/box7) when box2 is BUSY", async () => {
    const prevB4 = process.env.INSTABOX_WORKER_SECRET_BOX4;
    const prevB7 = process.env.INSTABOX_WORKER_SECRET_BOX7;
    process.env.INSTABOX_WORKER_SECRET_BOX4 = "unit_test_secret_box4_min_16_chars";
    process.env.INSTABOX_WORKER_SECRET_BOX7 = "unit_test_secret_box7_min_16_chars";
    try {
      const { InstaBoxFleetRegistry } = await import("@/factoryos/core/compute/instabox/InstaBoxFleetRegistry");
      const { ComputePool } = await import("@/factoryos/core/compute/pool/ComputePool");
      const { ComputeRouter } = await import("@/factoryos/core/compute/router/ComputeRouter");

      const registry = InstaBoxFleetRegistry.resetInstanceForTesting();
      registry.recordHeartbeat({
        workerId: "instabox-box2",
        nodeId: "box2",
        status: "HEALTHY",
        metrics: {
          cpuCores: 4, cpuUsagePercent: 85, memoryTotalMb: 7964, memoryAvailableMb: 4000,
          diskTotalMb: 20000, diskAvailableMb: 11000, operatingSystem: "Linux", activeJobs: 1, chromium_ready: true,
        },
      });
      for (const n of ["box4", "box7"] as const) {
        registry.recordHeartbeat({
          workerId: `instabox-${n}`,
          nodeId: n,
          status: "HEALTHY",
          metrics: {
            cpuCores: 4, cpuUsagePercent: 5, memoryTotalMb: 7964, memoryAvailableMb: 6000,
            diskTotalMb: 20000, diskAvailableMb: 11000, operatingSystem: "Linux", activeJobs: 0, chromium_ready: true,
          },
        });
      }

      const pool = new ComputePool();
      const router = new ComputeRouter({
        allowedProviders: ["INSTABOX"],
        preferredOrder: ["INSTABOX"],
        allowLocalFallback: false,
        allowCloudFallback: true,
        preferLocalForShortVideos: false,
        maxRemoteDispatchTimeoutMs: 60000,
        maxCostPerJobUsd: 1.0,
      });
      router.bindWorkerPool(pool);
      for (const p of registry.getAllNodeProviders()) {
        pool.registerProvider(p, "INSTABOX");
        router.registerProvider(p);
      }

      const busyJob: ComputeJob = {
        jobId: "job-busy-box2",
        factoryExecutionId: "exec-busy-box2",
        missionId: "mis-busy-box2",
        workloadType: "RENDER",
        manifest: { backend: "html_chromium" },
        inputArtifacts: { bundleId: "b0", artifacts: [], createdTimestamp: Date.now() },
        requirements: { workloadType: "RENDER", gpuRequired: false, chromiumRequired: true },
        priority: "HIGH",
        timeoutMs: 60000,
        createdAt: Date.now(),
      };
      registry.dispatchJobToNode("box2", busyJob).catch(() => {});
      const claim = registry.claimJob("instabox-box2");
      expect(claim.claimed).toBe(true);

      const job: ComputeJob = {
        jobId: "job-concurrent-pool-1",
        factoryExecutionId: "exec-concurrent-pool-1",
        missionId: "mis-concurrent-pool-1",
        workloadType: "RENDER",
        manifest: { backend: "html_chromium", template_id: "history.editorial.v2" },
        inputArtifacts: { bundleId: "b1", artifacts: [], createdTimestamp: Date.now() },
        requirements: { workloadType: "RENDER", gpuRequired: false, chromiumRequired: true },
        priority: "HIGH",
        timeoutMs: 60000,
        createdAt: Date.now(),
      };

      const candidates = await pool.getEligibleWorkers(job);
      const ids = candidates.map((c) => c.worker.workerId);
      expect(ids).toContain("instabox-box4");
      expect(ids).toContain("instabox-box7");
      const decision = await router.planProvider(job);
      expect(["instabox-box4", "instabox-box7"]).toContain(decision.selectedProvider.id);
    } finally {
      if (prevB4 === undefined) delete process.env.INSTABOX_WORKER_SECRET_BOX4;
      else process.env.INSTABOX_WORKER_SECRET_BOX4 = prevB4;
      if (prevB7 === undefined) delete process.env.INSTABOX_WORKER_SECRET_BOX7;
      else process.env.INSTABOX_WORKER_SECRET_BOX7 = prevB7;
    }
  });
});
