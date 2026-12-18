import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockReadJobManifest, mockVerifySession } = vi.hoisted(() => ({
  mockReadJobManifest: vi.fn(),
  mockVerifySession: vi.fn(),
}));

vi.mock("@/lib/jobs-history", () => ({
  readJobManifest: mockReadJobManifest,
}));

vi.mock("@/lib/auth/auth", () => ({
  verifySession: mockVerifySession,
}));

import { loadS3CasConfig } from "@/factoryos/core/compute/cas/S3CasDriver";
import { GET } from "@/app/api/media/video/[jobId]/route";

describe("S3CasDriver B2_ENDPOINT fallback & /api/media/video/[jobId] Range streaming", () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.B2_ENDPOINT_URL;
    delete process.env.B2_REGION;
    process.env.B2_ENDPOINT = "s3.eu-central-003.backblazeb2.com";
    process.env.B2_BUCKET_NAME = "botkeep-storage";
    process.env.B2_APPLICATION_KEY_ID = "test-key-id";
    process.env.B2_APPLICATION_KEY = "test-app-key";
    mockReadJobManifest.mockReset();
    mockVerifySession.mockResolvedValue({
      user: { uid: "owner-uid-1", email: "owner@shortforge.ai", role: "ADMIN" },
      isSecretKey: false,
    });
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it("loadS3CasConfig falls back to B2_ENDPOINT and derives B2_REGION when unset", () => {
    const cfg = loadS3CasConfig();
    expect(cfg.endpointUrl).toBe("https://s3.eu-central-003.backblazeb2.com");
    expect(cfg.region).toBe("eu-central-003");
    expect(cfg.bucketName).toBe("botkeep-storage");
  });

  it("streams 206 Partial Content with Content-Range when Range header is sent", async () => {
    mockReadJobManifest.mockResolvedValue({
      id: "job_2fd4daa9b0c6f973",
      jobId: "job_2fd4daa9b0c6f973",
      status: "completed",
      localVideoPath:
        "s3://botkeep-storage/cas/60/60ba5af3fab0eed6c6d4d97f42ae9f07de7e233e303d951d1a0ccf41750a453c.mp4",
      artifactSha256: "60ba5af3fab0eed6c6d4d97f42ae9f07de7e233e303d951d1a0ccf41750a453c",
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
        status: 206,
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": "8",
          "Content-Range": "bytes 0-7/10272456",
        },
      }),
    );
    global.fetch = fetchMock as any;

    const req = new Request("https://shortforge.gokul.software/api/media/video/job_2fd4daa9b0c6f973", {
      headers: { Range: "bytes=0-7" },
    });
    const res = await GET(req, { params: Promise.resolve({ jobId: "job_2fd4daa9b0c6f973" }) });

    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Type")).toBe("video/mp4");
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");
    expect(res.headers.get("Content-Range")).toBe("bytes 0-7/10272456");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("https://s3.eu-central-003.backblazeb2.com/botkeep-storage/cas/60/"),
      { headers: { Range: "bytes=0-7" } },
    );
  });

  it("falls back to ORCHESTRATOR_URL Range proxy when B2/manifest misses", async () => {
    mockReadJobManifest.mockResolvedValue(null);
    process.env.ORCHESTRATOR_URL = "https://box1.instabox.test";
    process.env.INTERNAL_API_SECRET_KEY = "test-internal-secret";

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 206,
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": "4",
          "Content-Range": "bytes 0-3/10272456",
        },
      }),
    );
    global.fetch = fetchMock as any;

    const req = new Request("https://shortforge.gokul.software/api/media/video/job_2fd4daa9b0c6f973", {
      headers: { Range: "bytes=0-3" },
    });
    const res = await GET(req, { params: Promise.resolve({ jobId: "job_2fd4daa9b0c6f973" }) });

    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Type")).toBe("video/mp4");
    expect(res.headers.get("Content-Range")).toBe("bytes 0-3/10272456");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://box1.instabox.test/api/media/video/job_2fd4daa9b0c6f973",
      {
        headers: {
          Range: "bytes=0-3",
          Authorization: "Bearer test-internal-secret",
        },
      },
    );
  });

  it("returns 403 Forbidden when a non-owner Basic User requests another user's video", async () => {
    mockVerifySession.mockResolvedValue({
      user: { uid: "other-user-uid", email: "other@shortforge.ai", role: "USER" },
      isSecretKey: false,
    });
    mockReadJobManifest.mockResolvedValue({
      id: "job_2fd4daa9b0c6f973",
      jobId: "job_2fd4daa9b0c6f973",
      userId: "owner-uid-1",
      status: "completed",
    });

    const req = new Request("https://shortforge.gokul.software/api/media/video/job_2fd4daa9b0c6f973");
    const res = await GET(req, { params: Promise.resolve({ jobId: "job_2fd4daa9b0c6f973" }) });
    expect(res.status).toBe(403);
  });

  it("returns 307 redirect to signed B2 URL on Vercel so browser <video> streams natively without 4.5MB/chunked stalls", async () => {
    mockReadJobManifest.mockResolvedValue({
      id: "job_2fd4daa9b0c6f973",
      jobId: "job_2fd4daa9b0c6f973",
      userId: "owner-uid-1",
      status: "completed",
      artifactSha256: "60" + "a".repeat(62),
    });
    process.env.VERCEL = "1";
    const req = new Request("https://shortforge.gokul.software/api/media/video/job_2fd4daa9b0c6f973", {
      headers: { Range: "bytes=0-" },
    });
    const res = await GET(req, { params: Promise.resolve({ jobId: "job_2fd4daa9b0c6f973" }) });
    delete process.env.VERCEL;

    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toContain(
      "https://s3.eu-central-003.backblazeb2.com/botkeep-storage/cas/60/",
    );
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });
});
