import { describe, it, expect, vi, afterEach } from "vitest";
import { ComputeRouter } from "@/factoryos/core/compute/router/ComputeRouter";

describe("Regressive Audit Remediation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("GET/POST /api/admin/renderer fail closed with 401 unauth and 403 for USER", async () => {
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifyAuthAndRole: vi.fn().mockRejectedValue(
          Object.assign(new Error("Authentication required"), { status: 401 }),
        ),
      };
    });

    const route = await import("@/app/api/admin/renderer/route");
    expect((await route.GET(new Request("https://shortforge.gokul.software/api/admin/renderer"))).status).toBe(401);
    expect(
      (
        await route.POST(
          new Request("https://shortforge.gokul.software/api/admin/renderer", {
            method: "POST",
            body: JSON.stringify({ backend: "html_chromium" }),
          }),
        )
      ).status,
    ).toBe(401);

    vi.resetModules();
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifyAuthAndRole: vi.fn().mockRejectedValue(
          Object.assign(new Error("Forbidden"), { status: 403 }),
        ),
      };
    });

    const routeForbidden = await import("@/app/api/admin/renderer/route");
    expect((await routeForbidden.GET(new Request("https://shortforge.gokul.software/api/admin/renderer"))).status).toBe(403);
    expect(
      (
        await routeForbidden.POST(
          new Request("https://shortforge.gokul.software/api/admin/renderer", {
            method: "POST",
            body: JSON.stringify({ backend: "html_chromium" }),
          }),
        )
      ).status,
    ).toBe(403);
  });

  it("POST /api/overseer/command fails closed with 401 unauth and 403 for USER", async () => {
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifyAuthAndRole: vi.fn().mockRejectedValue(
          Object.assign(new Error("Authentication required"), { status: 401 }),
        ),
      };
    });

    const { POST } = await import("@/app/api/overseer/command/route");
    const res401 = await POST(
      new Request("https://shortforge.gokul.software/api/overseer/command", {
        method: "POST",
        body: JSON.stringify({ command: "status" }),
      }) as any,
    );
    expect(res401.status).toBe(401);

    vi.resetModules();
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifyAuthAndRole: vi.fn().mockRejectedValue(
          Object.assign(new Error("Forbidden"), { status: 403 }),
        ),
      };
    });

    const { POST: POST403 } = await import("@/app/api/overseer/command/route");
    const res403 = await POST403(
      new Request("https://shortforge.gokul.software/api/overseer/command", {
        method: "POST",
        body: JSON.stringify({ command: "status" }),
      }) as any,
    );
    expect(res403.status).toBe(403);
  });

  it("GET /api/publish/queue fails closed with 401 when unauthenticated", async () => {
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifySession: vi.fn().mockRejectedValue(new actual.UnauthorizedError("Authentication required")),
      };
    });

    const { GET } = await import("@/app/api/publish/queue/route");
    const res = await GET(new Request("https://shortforge.gokul.software/api/publish/queue") as any);
    expect(res.status).toBe(401);
  });

  it("retired Better Auth catch-all /api/auth/[...all] returns 410 Gone", async () => {
    const authAll = await import("@/app/api/auth/[...all]/route");
    const resGet = await authAll.GET();
    const resPost = await authAll.POST();
    expect(resGet.status).toBe(410);
    expect(resPost.status).toBe(410);
  });

  it("POST /api/instabox/prewarm rate limits non-admin users after 5 reqs/60s with 429", async () => {
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifySession: vi.fn().mockResolvedValue({
          user: { uid: "rate-limit-user-test", email: "user@test.local", role: "USER" },
          isSecretKey: false,
        }),
      };
    });
    vi.doMock("@/lib/instabox/wake-client", () => ({
      wakeFleetCascade: vi.fn().mockResolvedValue({ ok: true, tier: "tier1_health", awake: true }),
    }));

    const { POST } = await import("@/app/api/instabox/prewarm/route");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await POST(
        new Request("https://shortforge.gokul.software/api/instabox/prewarm", { method: "POST" }) as any,
      );
      statuses.push(res.status);
    }
    expect(statuses[5]).toBe(429);
  });

  it("ComputeRouter round-robins across equal-score workers instead of pinning box2", async () => {
    const { ComputePool } = await import("@/factoryos/core/compute/pool/ComputePool");
    const { InstaBoxFleetRegistry } = await import("@/factoryos/core/compute/instabox/InstaBoxFleetRegistry");

    const prevB2 = process.env.INSTABOX_WORKER_SECRET_BOX2;
    const prevB4 = process.env.INSTABOX_WORKER_SECRET_BOX4;
    const prevB7 = process.env.INSTABOX_WORKER_SECRET_BOX7;
    process.env.INSTABOX_WORKER_SECRET_BOX2 = "unit-test-secret-box2";
    process.env.INSTABOX_WORKER_SECRET_BOX4 = "unit-test-secret-box4";
    process.env.INSTABOX_WORKER_SECRET_BOX7 = "unit-test-secret-box7";

    try {
      const registry = InstaBoxFleetRegistry.resetInstanceForTesting();
      for (const nodeId of ["box2", "box4", "box7"] as const) {
        registry.recordHeartbeat({
          workerId: `instabox-${nodeId}`,
          nodeId,
          status: "HEALTHY",
          metrics: {
            cpuCores: 4,
            cpuUsagePercent: 10,
            memoryTotalMb: 7980,
            memoryAvailableMb: 6500,
            diskTotalMb: 50000,
            diskAvailableMb: 40000,
            operatingSystem: "Debian 13.7",
            activeJobs: 0,
            chromium_ready: true,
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

      const picked = new Set<string>();
      for (let i = 0; i < 6; i++) {
        const decision = await router.planProvider({
          jobId: `job_rr_${i}`,
          factoryExecutionId: `exec_rr_${i}`,
          missionId: `mis_rr_${i}`,
          workloadType: "RENDER",
          manifest: { backend: "html_chromium", template_id: "coding.explainer.v2" },
          inputArtifacts: { bundleId: `b_${i}`, artifacts: [], createdTimestamp: Date.now() },
          requirements: { workloadType: "RENDER", gpuRequired: false, chromiumRequired: true },
          priority: "HIGH",
          timeoutMs: 60000,
          createdAt: Date.now(),
        });
        picked.add(decision.selectedProvider.id);
      }
      expect(Array.from(picked).sort()).toEqual([
        "instabox-box2",
        "instabox-box4",
        "instabox-box7",
      ]);
    } finally {
      if (prevB2 === undefined) delete process.env.INSTABOX_WORKER_SECRET_BOX2;
      else process.env.INSTABOX_WORKER_SECRET_BOX2 = prevB2;
      if (prevB4 === undefined) delete process.env.INSTABOX_WORKER_SECRET_BOX4;
      else process.env.INSTABOX_WORKER_SECRET_BOX4 = prevB4;
      if (prevB7 === undefined) delete process.env.INSTABOX_WORKER_SECRET_BOX7;
      else process.env.INSTABOX_WORKER_SECRET_BOX7 = prevB7;
    }
  });

  it("GET /api/library/[videoId] returns null instead of fabricated geo/45/4.5/60 defaults", async () => {
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifySession: vi.fn().mockResolvedValue({
          user: { uid: "owner-1", email: "owner@test.local", role: "USER" },
          isSecretKey: false,
        }),
      };
    });
    vi.doMock("@/lib/firebase-admin", () => ({
      db: {
        collection: () => ({
          doc: () => ({
            get: vi.fn().mockResolvedValue({
              exists: true,
              id: "job_coding_123",
              data: () => ({
                userId: "owner-1",
                jobId: "job_coding_123",
                topic: "Python Mutable Default Argument Trap",
                engineId: "coding",
                status: "completed",
                createdAt: "2026-12-18T16:05:44.000Z",
              }),
            }),
          }),
        }),
      },
    }));

    const { GET } = await import("@/app/api/library/[videoId]/route");
    const res = await GET(
      new Request("https://shortforge.gokul.software/api/library/job_coding_123") as any,
      { params: Promise.resolve({ videoId: "job_coding_123" }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.video.engineId).toBe("coding");
    expect(body.video.engineMode).toBeNull();
    expect(body.video.durationSeconds).toBeNull();
    expect(body.video.sizeMb).toBeNull();
    expect(body.video.fps).toBeNull();
  });

  it("resolveWritableStateDir redirects factoryos_state to os.tmpdir() when VERCEL=1", async () => {
    const os = await import("node:os");
    const path = await import("node:path");
    const { resolveWritableStateDir } = await import("@/factoryos/core/database/writable-state-dir");

    const prevVercel = process.env.VERCEL;
    try {
      process.env.VERCEL = "1";
      expect(resolveWritableStateDir("factoryos_state")).toBe(
        path.join(os.tmpdir(), "shortforge", "factoryos_state"),
      );
      expect(resolveWritableStateDir("factoryos_state", "aer", "episodes.jsonl")).toBe(
        path.join(os.tmpdir(), "shortforge", "factoryos_state", "aer", "episodes.jsonl"),
      );

      delete process.env.VERCEL;
      expect(resolveWritableStateDir("factoryos_state")).toBe(
        path.join(process.cwd(), "data", "factoryos_state"),
      );
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
    }
  });

  it("middleware allows unauthenticated GET /forgot-password, /privacy and /terms without 307 redirect", async () => {
    const { NextRequest } = await import("next/server");
    const { middleware } = await import("@/middleware");

    for (const p of ["/forgot-password", "/privacy", "/terms"]) {
      const res = middleware(new NextRequest(`https://shortforge.gokul.software${p}`));
      expect(res.status).not.toBe(307);
      expect(res.status).not.toBe(302);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("IntelligentRouter bounds concurrent OmniRoute calls to OMNIROUTE_MAX_CONCURRENT=2", async () => {
    const prevBase = process.env.OMNIROUTE_BASE_URL;
    const prevKey = process.env.OMNIROUTE_API_KEY;
    const prevMax = process.env.OMNIROUTE_MAX_CONCURRENT;
    process.env.OMNIROUTE_BASE_URL = "http://127.0.0.1:20128/v1";
    process.env.OMNIROUTE_API_KEY = "unit-test-omni-key";
    process.env.OMNIROUTE_MAX_CONCURRENT = "2";

    let active = 0;
    let peak = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 35));
      active--;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    try {
      const { IntelligentRouter } = await import("@/ai/intelligent-router");
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          IntelligentRouter.routeExecute(
            { capability: "CLASSIFICATION", subtask: "json" },
            { prompt: `classify ${i}` },
          ),
        ),
      );
      expect(results).toHaveLength(8);
      expect(results.every((r) => r === "ok")).toBe(true);
      expect(peak).toBeLessThanOrEqual(2);
      expect(fetchSpy).toHaveBeenCalledTimes(8);
    } finally {
      if (prevBase === undefined) delete process.env.OMNIROUTE_BASE_URL;
      else process.env.OMNIROUTE_BASE_URL = prevBase;
      if (prevKey === undefined) delete process.env.OMNIROUTE_API_KEY;
      else process.env.OMNIROUTE_API_KEY = prevKey;
      if (prevMax === undefined) delete process.env.OMNIROUTE_MAX_CONCURRENT;
      else process.env.OMNIROUTE_MAX_CONCURRENT = prevMax;
    }
  });
});
