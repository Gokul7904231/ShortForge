import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { NextRequest } from "next/server";
import { ComputeGateway } from "../core/compute/gateway/ComputeGateway";
import { InstaBoxFleetRegistry } from "../core/compute/instabox/InstaBoxFleetRegistry";
import * as TreasuryRuntime from "../core/treasury/TreasuryRuntime";
import { createTreasuryAccount } from "../core/treasury/TreasuryLedger";
import { RateLimiter } from "../../lib/auth/rate-limiter";
import {
  GET as dispatchGet,
  POST as dispatchPost,
} from "../../app/api/rendering/instabox/dispatch/route";

describe("async-dispatch: /api/rendering/instabox/dispatch async=true mode", () => {
  const VALID_SECRET = "async-dispatch-admin-secret-32chars";
  const originalSecret = process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET;

  beforeEach(() => {
    RateLimiter._resetForTesting();
    process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET = VALID_SECRET;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalSecret !== undefined) {
      process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET = originalSecret;
    } else {
      delete process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET;
    }
  });

  it("returns 202 immediately when async=true and resolves via GET ?jobId=... polling", async () => {
    const registry = InstaBoxFleetRegistry.resetInstanceForTesting();
    vi.spyOn(registry, "authenticateControlPlaneAdmin").mockReturnValue(true);

    const treasury = await TreasuryRuntime.getTreasuryRuntime();
    await treasury.ensureAccount(createTreasuryAccount("factory", 25, 10_000));

    const tmpFile = path.join(os.tmpdir(), `sf-async-dispatch-${Date.now()}.mp4`);
    const payloadBytes = Buffer.from("async-dispatch-mp4-bytes");
    fs.writeFileSync(tmpFile, payloadBytes);
    const expectedSha = crypto.createHash("sha256").update(payloadBytes).digest("hex");

    let resolveSubmit!: (val: any) => void;
    const submitPromise = new Promise((res) => {
      resolveSubmit = res;
    });

    vi.spyOn(ComputeGateway, "getInstance").mockReturnValue({
      bindTreasury: vi.fn(),
      getPool: vi.fn(() => ({ snapshot: async () => [] })),
      submitJob: vi.fn(() => submitPromise),
    } as any);

    const jobId = `async-job-${Date.now()}`;
    const postReq = new NextRequest("http://localhost:3000/api/rendering/instabox/dispatch", {
      method: "POST",
      headers: {
        authorization: `Bearer ${VALID_SECRET}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        async: true,
        jobId,
        topic: "Async cold-start test",
      }),
    });

    const postRes = await dispatchPost(postReq);
    expect(postRes.status).toBe(202);
    const postBody = await postRes.json();
    expect(postBody.success).toBe(true);
    expect(postBody.async).toBe(true);
    expect(postBody.jobId).toBe(jobId);
    expect(postBody.status).toBe("ACCEPTED");
    expect(postBody.pollUrl).toContain(jobId);

    // Resolve background submitJob
    resolveSubmit({
      receipt: {
        receiptId: `rcpt-${jobId}`,
        executionId: `exec-${jobId}`,
        jobId,
        factoryExecutionId: `fx-${jobId}`,
        providerId: "instabox-box5",
        providerType: "INSTABOX",
        executionModel: "PERSISTENT_WORKER",
        status: "COMPLETED",
        exitCode: 0,
        outputArtifacts: [
          {
            artifactId: `art-${jobId}`,
            role: "output_mp4",
            mimeType: "video/mp4",
            uri: tmpFile,
            sha256: expectedSha,
            byteLength: payloadBytes.length,
          },
        ],
        metrics: { startupTimeMs: 10, executionTimeMs: 1000, transferTimeMs: 50, totalTimeMs: 1060 },
        completedAt: new Date().toISOString(),
      },
      failovers: [],
    });

    // Poll until COMPLETED
    let finalBody: any = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const pollReq = new NextRequest(
        `http://localhost:3000/api/rendering/instabox/dispatch?jobId=${encodeURIComponent(jobId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${VALID_SECRET}` },
        },
      );
      const pollRes = await dispatchGet(pollReq);
      expect(pollRes.status).toBe(200);
      finalBody = await pollRes.json();
      if (finalBody.status === "COMPLETED") break;
    }

    expect(finalBody?.status).toBe("COMPLETED");
    expect(finalBody?.sha256Match).toBe(true);
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  });

  it("returns 404 when polling an unknown async dispatch jobId", async () => {
    const req = new NextRequest(
      "http://localhost:3000/api/rendering/instabox/dispatch?jobId=nonexistent-job-999",
      {
        method: "GET",
        headers: { authorization: `Bearer ${VALID_SECRET}` },
      },
    );
    const res = await dispatchGet(req);
    expect(res.status).toBe(404);
  });
});
