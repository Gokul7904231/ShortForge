import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { NextRequest } from "next/server";
import { ComputeGateway } from "../core/compute/gateway/ComputeGateway";
import { InstaBoxFleetRegistry } from "../core/compute/instabox/InstaBoxFleetRegistry";
import { computeTreasuryExecutionScopeDigest } from "../core/treasury/TreasuryScope";
import { POST as dispatchPost } from "../../app/api/rendering/instabox/dispatch/route";

describe("POST /api/rendering/instabox/dispatch TreasuryEconomicPermit admission", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (originalNodeEnv !== undefined) {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it("rejects production ComputeGateway.submitJob when no TreasuryEconomicPermit is provided", async () => {
    const gateway = ComputeGateway.resetInstanceForTesting();
    await expect(
      gateway.submitJob(
        {
          jobId: "job-no-permit",
          factoryExecutionId: "fx-no-permit",
          missionId: "mission-no-permit",
          workloadType: "RENDER",
          manifest: {},
          inputArtifacts: { bundleId: "b-1", artifacts: [], createdTimestamp: Date.now() },
          requirements: { workloadType: "RENDER", gpuRequired: false, minCpuCores: 2, minMemoryMb: 4000 },
          priority: "HIGH",
          timeoutMs: 60000,
          createdAt: new Date().toISOString(),
        },
        undefined,
        "INSTABOX",
      ),
    ).rejects.toThrow("[ComputeGateway] Production render requires an active TreasuryEconomicPermit");
  });

  it("mints a bounded TreasuryEconomicPermit and passes it to ComputeGateway.submitJob in production", async () => {
    const registry = InstaBoxFleetRegistry.getInstance();
    vi.spyOn(registry, "authenticateControlPlaneAdmin").mockReturnValue(true);

    const tmpFile = path.join(os.tmpdir(), `sf-smoke-permit-${Date.now()}.mp4`);
    const payloadBytes = Buffer.from("fake-mp4-bytes-for-permit-test");
    fs.writeFileSync(tmpFile, payloadBytes);
    const expectedSha = crypto.createHash("sha256").update(payloadBytes).digest("hex");

    const submitJobSpy = vi.fn(async (job, _onProgress, _providerType, _permit) => ({
      receipt: {
        receiptId: "rcpt-1",
        executionId: "exec-1",
        jobId: job.jobId,
        factoryExecutionId: job.factoryExecutionId,
        providerId: "instabox-box3",
        providerType: "INSTABOX",
        executionModel: "CONTAINER",
        status: "COMPLETED",
        exitCode: 0,
        outputArtifacts: [
          {
            artifactId: "art-1",
            role: "output_mp4",
            sha256: expectedSha,
            byteLength: payloadBytes.length,
            mimeType: "video/mp4",
            uri: tmpFile,
          },
        ],
        metrics: { startupTimeMs: 10, executionTimeMs: 100, transferTimeMs: 5, totalTimeMs: 115 },
      },
      failovers: [],
    }));

    const bindTreasurySpy = vi.fn();
    vi.spyOn(ComputeGateway, "getInstance").mockReturnValue({
      submitJob: submitJobSpy,
      bindTreasury: bindTreasurySpy,
    } as any);

    const req = new NextRequest("http://127.0.0.1:3000/api/rendering/instabox/dispatch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer test-admin-secret",
      },
      body: JSON.stringify({
        jobId: "smoke-permit-001",
        topic: "Treasury Permit Test",
        duration: 15,
      }),
    });

    const res = await dispatchPost(req);
    const json = await res.json();
    fs.rmSync(tmpFile, { force: true });

    expect(json.error).toBeUndefined();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(bindTreasurySpy).toHaveBeenCalledTimes(1);
    expect(submitJobSpy).toHaveBeenCalledTimes(1);

    const submittedJob = submitJobSpy.mock.calls[0][0];
    const permit = submitJobSpy.mock.calls[0][3];
    expect(permit).toBeDefined();
    expect(permit.missionId).toBe(submittedJob.missionId);
    expect(permit.floorId).toBe("floor06_rendering");
    expect(permit.scopeDigest).toBe(
      computeTreasuryExecutionScopeDigest({
        version: 1,
        missionId: submittedJob.missionId,
        jobId: submittedJob.jobId,
        floorId: "floor06_rendering",
        overseerCommandId: permit.overseerCommandId,
        renderIntent: undefined,
      }),
    );
  });
});
