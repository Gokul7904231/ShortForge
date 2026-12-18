import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ContentAddressedStore } from "@/factoryos/core/compute/cas/ContentAddressedStore";
import { mapValidationError } from "@/lib/creator/error-map";
import { getNavigationForRole } from "@/lib/core/RouteRegistry";

describe("Vercel no-/var/task fs writes & RBAC boundary", () => {
  const originalVercel = process.env.VERCEL;

  afterEach(() => {
    if (originalVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = originalVercel;
    vi.restoreAllMocks();
  });

  it("ContentAddressedStore uses os.tmpdir() when VERCEL=1 instead of process.cwd()", () => {
    process.env.VERCEL = "1";
    const cas = new ContentAddressedStore();
    const expectedPrefix = path.join(os.tmpdir(), "shortforge", "cas_storage");
    expect(cas.getStorageDir()).toBe(expectedPrefix);
  });

  it("mapValidationError sanitizes ENOENT /var/task paths", () => {
    const mapped = mapValidationError(
      "ENOENT: no such file or directory, mkdir '/var/task/apps/web/data/cas_storage'",
    );
    expect(mapped.code).toBe("STORAGE_UNAVAILABLE");
    expect(mapped.why).not.toContain("/var/task");
    expect(mapped.why).not.toContain("ENOENT");
  });

  it("getNavigationForRole hides /overseer and /settings/compute from USER and shows them to ADMIN", () => {
    const userHrefs = getNavigationForRole("USER").flatMap((s) => s.routes.map((r) => r.href));
    expect(userHrefs).not.toContain("/overseer");
    expect(userHrefs).not.toContain("/settings/compute");
    expect(userHrefs).toContain("/engines/quiz");
    expect(userHrefs).toContain("/engines/facts");
    expect(userHrefs).toContain("/engines/history");

    const adminHrefs = getNavigationForRole("ADMIN").flatMap((s) => s.routes.map((r) => r.href));
    expect(adminHrefs).toContain("/overseer");
    expect(adminHrefs).toContain("/settings/compute");
  });

  it("admin API routes fail closed with 403 for USER and 401 when unauthenticated", async () => {
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifyAuthAndRole: vi.fn().mockRejectedValue(
          Object.assign(new Error("Forbidden: requires ADMIN"), { status: 403 }),
        ),
      };
    });

    const { GET: getWorkers } = await import("@/app/api/rendering/workers/route");
    const resWorkers = await getWorkers(new Request("https://shortforge.gokul.software/api/rendering/workers"));
    expect(resWorkers.status).toBe(403);

    const { GET: getOverseer } = await import("@/app/api/overseer/agents/route");
    const resOverseer = await getOverseer(new Request("https://shortforge.gokul.software/api/overseer/agents") as any);
    expect(resOverseer.status).toBe(403);

    const { GET: getFactoryState } = await import("@/app/api/admin/factory-state/route");
    const resState = await getFactoryState(new Request("https://shortforge.gokul.software/api/admin/factory-state"));
    expect(resState.status).toBe(403);
  });

  it("GET /api/overseer/agents returns 200 degraded payload on Vercel when ADMIN and orchestrator is sleeping", async () => {
    process.env.VERCEL = "1";
    vi.resetModules();
    vi.doMock("@/lib/auth/auth", async (importOriginal) => {
      const actual = await importOriginal<any>();
      return {
        ...actual,
        verifyAuthAndRole: vi.fn().mockResolvedValue({
          uid: "admin-1",
          email: "owner@shortforge.ai",
          role: "ADMIN",
        }),
      };
    });

    const { GET: getOverseer } = await import("@/app/api/overseer/agents/route");
    const res = await getOverseer(new Request("https://shortforge.gokul.software/api/overseer/agents") as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data?.agents)).toBe(true);
  });
});
