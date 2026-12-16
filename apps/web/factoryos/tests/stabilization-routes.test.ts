import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockVerifySession = vi.fn();
const mockReadJobManifest = vi.fn();
const mockSaveJobManifest = vi.fn();
const mockGetTreasuryRuntime = vi.fn();
const mockGetGenerationQuota = vi.fn();

vi.mock("@/lib/auth/auth", () => ({
  verifySession: (...args: any[]) => mockVerifySession(...args),
  verifyWritePermission: vi.fn(),
}));

vi.mock("@/lib/fingerprint/server", () => ({
  extractDeviceContext: vi.fn().mockReturnValue({ ip: "127.0.0.1", userAgent: "vitest" }),
}));

vi.mock("@/lib/jobs-history", () => ({
  readJobManifest: (...args: any[]) => mockReadJobManifest(...args),
  saveJobManifest: (...args: any[]) => mockSaveJobManifest(...args),
}));

vi.mock("@/factoryos/core/treasury/TreasuryRuntime", () => ({
  getTreasuryRuntime: (...args: any[]) => mockGetTreasuryRuntime(...args),
}));

vi.mock("@/factoryos/core/treasury/TreasuryQuotaAdmission", () => ({
  TreasuryQuotaAdmission: class {
    getGenerationQuota(...args: any[]) {
      return mockGetGenerationQuota(...args);
    }
    releaseGenerationSlot() {
      return Promise.resolve();
    }
    finalizeGenerationSlot() {
      return Promise.resolve();
    }
  },
}));

vi.mock("@/lib/firebase-admin", () => ({
  db: null,
}));

vi.mock("@/lib/capabilities/CapabilityManager", () => ({
  CapabilityManager: { init: vi.fn().mockResolvedValue(undefined), getAll: vi.fn().mockReturnValue([]) },
}));

vi.mock("@/ai/capability-registry", () => ({
  AIProviderRegistry: { getAll: vi.fn().mockReturnValue([]), registerPlugin: vi.fn(), getPlugin: vi.fn() },
}));

vi.mock("@/lib/core/EngineDiscovery", () => ({
  EngineDiscovery: { listEngines: vi.fn().mockReturnValue([]) },
}));

vi.mock("@/ai/event-bus", () => ({
  EventBus: { getRecentEvents: vi.fn().mockReturnValue([]), subscribe: vi.fn().mockReturnValue(() => {}) },
}));

vi.mock("@/storage/upload-queue", () => ({
  StorageQueue: { getStatus: vi.fn().mockReturnValue({ active: 0, queued: 0 }) },
}));

vi.mock("@/publishing/publisher-queue", () => ({
  PublisherQueue: { getStatus: vi.fn().mockReturnValue({ active: 0, queued: 0 }) },
}));

vi.mock("@/lib/overseer/factoryos-runtime", () => ({
  getFactoryOSController: vi.fn().mockReturnValue(null),
}));

describe("ShortForge P0 Stabilization Route Contracts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("/api/user/quota returns 401 on invalid session and 503 (never 500, never 5/5) on Firestore outage", async () => {
    const { GET } = await import("../../app/api/user/quota/route");

    mockVerifySession.mockRejectedValueOnce(Object.assign(new Error("Unauthorized: invalid token"), { status: 401 }));
    const res401 = await GET(new NextRequest("http://localhost/api/user/quota"));
    expect(res401.status).toBe(401);
    const body401 = await res401.json();
    expect(body401.success).toBe(false);
    expect(body401.quota).toBeUndefined();

    mockVerifySession.mockResolvedValueOnce({ user: { uid: "u_basic", role: "VIEWER", email: "u@test.com" } });
    mockGetTreasuryRuntime.mockRejectedValueOnce(new Error("Firestore unavailable"));
    const res503 = await GET(new NextRequest("http://localhost/api/user/quota"));
    expect(res503.status).toBe(503);
    const body503 = await res503.json();
    expect(body503.success).toBe(false);
    expect(body503.quota).toBeUndefined();
  });

  it("/api/jobs/[id] returns 403 on cross-user access/cancel before any mutation", async () => {
    const { GET, DELETE } = await import("../../app/api/jobs/[id]/route");

    mockVerifySession.mockResolvedValue({ user: { uid: "attacker_uid", role: "VIEWER", email: "a@test.com" } });
    mockReadJobManifest.mockResolvedValue({
      jobId: "job_victim_1",
      userId: "victim_uid",
      status: "processing",
      executionToken: "secret_tok",
    });

    const resGet = await GET(new NextRequest("http://localhost/api/jobs/job_victim_1"), {
      params: Promise.resolve({ id: "job_victim_1" }),
    });
    expect(resGet.status).toBe(403);

    const resDel = await DELETE(new NextRequest("http://localhost/api/jobs/job_victim_1", { method: "DELETE" }), {
      params: Promise.resolve({ id: "job_victim_1" }),
    });
    expect(resDel.status).toBe(403);
    expect(mockSaveJobManifest).not.toHaveBeenCalled();
  });

  it("/api/factory-state/sse returns 401 unauthenticated and emits X-Accel-Buffering: no", async () => {
    const { GET } = await import("../../app/api/factory-state/sse/route");

    mockVerifySession.mockRejectedValueOnce(Object.assign(new Error("Unauthorized"), { status: 401 }));
    const res401 = await GET(new NextRequest("http://localhost/api/factory-state/sse"));
    expect(res401.status).toBe(401);

    mockVerifySession.mockResolvedValueOnce({ user: { uid: "u_1", role: "VIEWER", email: "u@test.com" } });
    const ac = new AbortController();
    const req = new NextRequest("http://localhost/api/factory-state/sse", { signal: ac.signal });
    const res200 = await GET(req);
    expect(res200.status).toBe(200);
    expect(res200.headers.get("X-Accel-Buffering")).toBe("no");
    ac.abort();
  });

  it("/api/rendering/callback rejects missing (400), stale (< active, 409), and future (> active, 409) attempt IDs", async () => {
    const { POST } = await import("../../app/api/rendering/callback/route");

    mockReadJobManifest.mockResolvedValue({
      jobId: "job_cb_1",
      activeAttempt: 2,
      attemptId: 2,
      status: "processing",
      executionToken: "exec_tok_123",
    });

    const makeReq = (payload: Record<string, unknown>) =>
      new NextRequest("http://localhost/api/rendering/callback", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-execution-token": "exec_tok_123",
        },
        body: JSON.stringify(payload),
      });

    const resMissing = await POST(makeReq({ jobId: "job_cb_1", status: "completed", workerId: "instabox-box2" }));
    expect(resMissing.status).toBe(400);

    const resStale = await POST(makeReq({ jobId: "job_cb_1", attemptId: 1, status: "completed", workerId: "instabox-box2" }));
    expect(resStale.status).toBe(409);

    const resFuture = await POST(makeReq({ jobId: "job_cb_1", attemptId: 3, status: "completed", workerId: "instabox-box2" }));
    expect(resFuture.status).toBe(409);
  });

  it("/api/generate-video enforces 429 rate limit above 10 req/min for non-admin users", async () => {
    const { POST } = await import("../../app/api/generate-video/route");
    mockVerifySession.mockResolvedValue({ user: { uid: "rate_user_1", role: "EDITOR", email: "r@test.com" } });

    let lastStatus = 0;
    let retryAfter: string | null = null;
    for (let i = 0; i < 11; i++) {
      const req = new NextRequest("http://localhost/api/generate-video", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}), // invalid body after rate-limit check, or hits rate limit on 11th
      });
      const res = await POST(req);
      lastStatus = res.status;
      retryAfter = res.headers.get("Retry-After");
    }
    expect(lastStatus).toBe(429);
    expect(retryAfter).toBeTruthy();
  });
});
