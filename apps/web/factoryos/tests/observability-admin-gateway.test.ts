import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ENV_KEYS = [
  "VERCEL",
  "ORCHESTRATOR_URL",
  "MISSION_INTAKE_SECRET",
  "INTERNAL_API_SECRET_KEY",
  "INSTABOX_CONTROL_PLANE_ADMIN_SECRET",
  "LANGFUSE_PUBLIC_KEY",
  "LANGFUSE_SECRET_KEY",
  "LANGFUSE_BASE_URL",
  "LANGFUSE_PROJECT_ID",
] as const;

function snapshotEnv(): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const key of ENV_KEYS) out[key] = process.env[key];
  return out;
}

function restoreEnv(snapshot: Record<string, string | undefined>): void {
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

describe("admin observability gateway", () => {
  let env: Record<string, string | undefined>;

  beforeEach(() => {
    env = snapshotEnv();
    for (const key of ENV_KEYS) delete process.env[key];
    vi.resetModules();
  });

  afterEach(() => {
    restoreEnv(env);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("accepts the internal proxy header on box1 but never on Vercel", async () => {
    process.env.MISSION_INTAKE_SECRET = "box1-internal-secret";
    const verifyMock = vi.fn().mockRejectedValue(new Error("Unauthorized"));
    vi.doMock("@/lib/auth/auth", () => ({ verifyAuthAndRole: verifyMock }));

    const { authorizeObservabilityAdmin } = await import(
      "../core/observability/ObservabilityAdminGateway"
    );
    const req = new Request("http://box1/api/admin/observability/summary", {
      headers: { "x-mission-intake-secret": "box1-internal-secret" },
    });

    await expect(authorizeObservabilityAdmin(req)).resolves.toEqual({
      ok: true,
      via: "internal",
    });
    expect(verifyMock).not.toHaveBeenCalled();

    process.env.VERCEL = "1";
    await expect(authorizeObservabilityAdmin(req)).resolves.toMatchObject({
      ok: false,
      status: 401,
    });
    expect(verifyMock).toHaveBeenCalledTimes(1);
  });

  it("middleware permits box1 internal observability calls and rejects them on Vercel", async () => {
    process.env.MISSION_INTAKE_SECRET = "box1-internal-secret";
    const { middleware } = await import("../../middleware");
    const { NextRequest } = await import("next/server");

    const box1Req = new NextRequest(
      "https://box1.instabox.sh/api/admin/observability/summary",
      { headers: { "x-mission-intake-secret": "box1-internal-secret" } },
    );
    const box1Res = middleware(box1Req);
    expect(box1Res.status).toBe(200);
    expect(box1Res.headers.get("x-middleware-next")).toBe("1");

    const badReq = new NextRequest(
      "https://box1.instabox.sh/api/admin/observability/summary",
      { headers: { "x-mission-intake-secret": "wrong" } },
    );
    expect(middleware(badReq).status).toBe(401);

    process.env.VERCEL = "1";
    const vercelReq = new NextRequest(
      "https://shortforge.gokul.software/api/admin/observability/summary",
      { headers: { "x-mission-intake-secret": "box1-internal-secret" } },
    );
    expect(middleware(vercelReq).status).toBe(401);
  });

  it("proxies Vercel admin observability requests to box1 with internal auth", async () => {
    process.env.VERCEL = "1";
    process.env.ORCHESTRATOR_URL = "https://box1.example.test/";
    process.env.MISSION_INTAKE_SECRET = "proxy-secret";
    process.env.LANGFUSE_PUBLIC_KEY = "pk-test";
    process.env.LANGFUSE_SECRET_KEY = "sk-test";

    vi.doMock("@/lib/auth/auth", () => ({
      verifyAuthAndRole: vi.fn().mockResolvedValue({
        user: { uid: "admin", role: "ADMIN" },
        isSecretKey: false,
      }),
    }));

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          kpis: { totalRuns: 4 },
          xray: { activeWorkers: [] },
          langfuseConfigured: true,
          status: "OK",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { GET } = await import(
      "../../app/api/admin/observability/summary/route"
    );
    const res = await GET(
      new Request(
        "https://shortforge.gokul.software/api/admin/observability/summary?window=24h",
      ),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "OK",
      kpis: { totalRuns: 4 },
      langfuseConfigured: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://box1.example.test/api/admin/observability/summary?window=24h",
    );
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["x-mission-intake-secret"]).toBe(
      "proxy-secret",
    );
  });

  it("degrades to a truthful 200 payload when box1 is unreachable", async () => {
    process.env.VERCEL = "1";
    process.env.ORCHESTRATOR_URL = "https://box1.example.test";
    process.env.MISSION_INTAKE_SECRET = "proxy-secret";

    vi.doMock("@/lib/auth/auth", () => ({
      verifyAuthAndRole: vi.fn().mockResolvedValue({
        user: { uid: "admin", role: "ADMIN" },
        isSecretKey: false,
      }),
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("ETIMEDOUT")),
    );

    const { GET } = await import(
      "../../app/api/admin/observability/summary/route"
    );
    const res = await GET(
      new Request(
        "https://shortforge.gokul.software/api/admin/observability/summary",
      ),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("CONTROL_PLANE_UNREACHABLE");
    expect(body.activeWorkers).toBeNull();
    expect(body.langfuseConfigured).toBe(false);
    expect(body.kpis.totalRuns).toBe(0);
    expect(body.langfuseTraceUrl).toBeNull();
  });

  it("preserves 401 unauthenticated and 403 non-admin RBAC", async () => {
    process.env.VERCEL = "1";
    process.env.ORCHESTRATOR_URL = "https://box1.example.test";
    process.env.MISSION_INTAKE_SECRET = "proxy-secret";

    const verifyMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("Session cookie missing or expired"))
      .mockRejectedValueOnce(
        new Error("Access denied! Administrator privileges required. Current role: USER"),
      );
    vi.doMock("@/lib/auth/auth", () => ({
      verifyAuthAndRole: verifyMock,
    }));

    const { GET } = await import(
      "../../app/api/admin/observability/summary/route"
    );
    const url = "https://shortforge.gokul.software/api/admin/observability/summary";
    expect((await GET(new Request(url))).status).toBe(401);
    expect((await GET(new Request(url))).status).toBe(403);
  });
});
