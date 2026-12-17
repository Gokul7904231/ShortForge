import { describe, it, expect, vi, beforeEach } from "vitest";

describe("QA-02: No hardcoded 50% progress fallback in /api/job-status/[id]", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("returns null progress instead of hardcoded 50 when job.progress is undefined and status is processing", async () => {
    vi.doMock("@/lib/auth/auth", () => ({
      verifySession: vi.fn(async () => ({
        user: { uid: "user-1", role: "USER" },
        isSecretKey: false,
      })),
    }));
    vi.doMock("../../lib/firebase-admin", () => ({
      db: {
        collection: () => ({
          doc: () => ({
            get: async () => ({
              exists: true,
              id: "job-123",
              data: () => ({
                userId: "user-1",
                status: "processing",
              }),
            }),
          }),
        }),
      },
    }));

    const { GET } = await import("../../app/api/job-status/[id]/route");
    const res = await GET(new Request("http://localhost:3000/api/job-status/job-123"), {
      params: Promise.resolve({ id: "job-123" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.progress).toBeNull();
  });

  it("returns 100 progress when status is completed and job.progress is undefined", async () => {
    vi.doMock("@/lib/auth/auth", () => ({
      verifySession: vi.fn(async () => ({
        user: { uid: "user-1", role: "USER" },
        isSecretKey: false,
      })),
    }));
    vi.doMock("../../lib/firebase-admin", () => ({
      db: {
        collection: () => ({
          doc: () => ({
            get: async () => ({
              exists: true,
              id: "job-124",
              data: () => ({
                userId: "user-1",
                status: "completed",
              }),
            }),
          }),
        }),
      },
    }));

    const { GET } = await import("../../app/api/job-status/[id]/route");
    const res = await GET(new Request("http://localhost:3000/api/job-status/job-124"), {
      params: Promise.resolve({ id: "job-124" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.progress).toBe(100);
  });
});
