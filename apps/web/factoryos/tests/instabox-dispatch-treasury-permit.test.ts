import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { NextRequest } from "next/server";
import { ComputeGateway } from "../core/compute/gateway/ComputeGateway";
import { InstaBoxFleetRegistry } from "../core/compute/instabox/InstaBoxFleetRegistry";
import { computeTreasuryExecutionScopeDigest } from "../core/treasury/TreasuryScope";
import * as TreasuryRuntime from "../core/treasury/TreasuryRuntime";
import { createTreasuryAccount } from "../core/treasury/TreasuryLedger";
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

  it("labels issuer authority truthfully as DISPATCH_STANDING_POLICY instead of impersonating OVERSEER", async () => {
    const registry = InstaBoxFleetRegistry.getInstance();
    vi.spyOn(registry, "authenticateControlPlaneAdmin").mockReturnValue(true);

    const treasury = await TreasuryRuntime.getTreasuryRuntime();
    await treasury.ensureAccount(createTreasuryAccount("factory", 25, 10_000));
    const reserveSpy = vi.spyOn(treasury, "reserve");

    const tmpFile = path.join(os.tmpdir(), `sf-smoke-policy-${Date.now()}.mp4`);
    const payloadBytes = Buffer.from("fake-mp4-bytes");
    fs.writeFileSync(tmpFile, payloadBytes);
    const expectedSha = crypto.createHash("sha256").update(payloadBytes).digest("hex");

    vi.spyOn(ComputeGateway, "getInstance").mockReturnValue({
      bindTreasury: vi.fn(),
      submitJob: vi.fn(async (job) => ({
        receipt: {
          receiptId: "rcpt-policy-1",
          executionId: "exec-policy-1",
          jobId: job.jobId,
          factoryExecutionId: job.factoryExecutionId,
          providerId: "instabox-box5",
          providerType: "INSTABOX",
          executionModel: "PERSISTENT_WORKER",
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
          metrics: { startupTimeMs: 10, executionTimeMs: 5000, transferTimeMs: 90, totalTimeMs: 5100 },
        },
        failovers: [],
      })),
    } as any);

    const req = new NextRequest("http://127.0.0.1:3000/api/rendering/instabox/dispatch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer test-admin-secret",
      },
      body: JSON.stringify({
        jobId: "smoke-policy-001",
        topic: "Truthful Issuer Test",
        duration: 15,
      }),
    });

    const res = await dispatchPost(req);
    const json = await res.json();
    fs.rmSync(tmpFile, { force: true });

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(reserveSpy).toHaveBeenCalledTimes(1);
    const cmd = reserveSpy.mock.calls[0][0];
    expect(cmd.issuer.authority).toBe("DISPATCH_STANDING_POLICY");
    expect(cmd.issuer.issuerId).toMatch(/^policy_instabox_/);
    expect(cmd.budgetEnvelope.maxRetries).toBe(2);
  });

  it("fails closed (402) when the Treasury account does not exist instead of minting funds on dispatch", async () => {
    const registry = InstaBoxFleetRegistry.getInstance();
    vi.spyOn(registry, "authenticateControlPlaneAdmin").mockReturnValue(true);

    const req = new NextRequest("http://127.0.0.1:3000/api/rendering/instabox/dispatch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer test-admin-secret",
      },
      body: JSON.stringify({
        jobId: "smoke-unfunded-001",
        overseerCommandId: "ovr_real_cmd_001",
        accountId: "nonexistent-account-xyz",
        topic: "Unfunded Account Test",
        duration: 15,
      }),
    });

    const res = await dispatchPost(req);
    const json = await res.json();
    expect(res.status).toBe(402);
    expect(json.success).toBe(false);
  });

  it("mints a bounded TreasuryEconomicPermit, reconciles stale reservations, and settles with measured receipt metrics", async () => {
    const registry = InstaBoxFleetRegistry.getInstance();
    vi.spyOn(registry, "authenticateControlPlaneAdmin").mockReturnValue(true);

    const treasury = await TreasuryRuntime.getTreasuryRuntime();
    await treasury.ensureAccount(createTreasuryAccount("factory", 25, 10_000));
    const expireSpy = vi.spyOn(treasury, "expireDueReservations");
    const settleSpy = vi.spyOn(treasury, "settle");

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
        providerId: "instabox-box5",
        providerType: "INSTABOX",
        executionModel: "PERSISTENT_WORKER",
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
        metrics: { startupTimeMs: 10, executionTimeMs: 5900, transferTimeMs: 90, totalTimeMs: 6000 },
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
        jobId: "smoke-permit-002",
        overseerCommandId: "ovr_real_cmd_002",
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
    expect(expireSpy).toHaveBeenCalledWith("factory");
    expect(settleSpy).toHaveBeenCalledTimes(1);

    const settleConsumption = settleSpy.mock.calls[0][1];
    expect(settleConsumption.actualDurationMs).toBe(6000);
    expect(settleConsumption.executionEvidenceId).toBe("rcpt-1");
    expect(settleConsumption.verified).toBe(true);

    const submittedJob = submitJobSpy.mock.calls[0][0];
    const permit = submitJobSpy.mock.calls[0][3];
    expect(permit).toBeDefined();
    expect(permit.overseerCommandId).toBe("policy_instabox_smoke-permit-002");
    expect(permit.scopeDigest).toBe(
      computeTreasuryExecutionScopeDigest({
        version: 1,
        missionId: submittedJob.missionId,
        jobId: submittedJob.jobId,
        floorId: "floor06_rendering",
        overseerCommandId: "policy_instabox_smoke-permit-002",
        renderIntent: undefined,
      }),
    );
  });

  it("fails closed (500) if Treasury settle throws instead of swallowing the error", async () => {
    const registry = InstaBoxFleetRegistry.getInstance();
    vi.spyOn(registry, "authenticateControlPlaneAdmin").mockReturnValue(true);

    const treasury = await TreasuryRuntime.getTreasuryRuntime();
    await treasury.ensureAccount(createTreasuryAccount("factory", 25, 10_000));
    vi.spyOn(treasury, "settle").mockRejectedValueOnce(new Error("Ledger write failure"));
    const errorLogSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const tmpFile = path.join(os.tmpdir(), `sf-smoke-settle-fail-${Date.now()}.mp4`);
    const payloadBytes = Buffer.from("fake-mp4-bytes");
    fs.writeFileSync(tmpFile, payloadBytes);
    const expectedSha = crypto.createHash("sha256").update(payloadBytes).digest("hex");

    vi.spyOn(ComputeGateway, "getInstance").mockReturnValue({
      bindTreasury: vi.fn(),
      submitJob: vi.fn(async (job) => ({
        receipt: {
          receiptId: "rcpt-fail-settle",
          executionId: "exec-fail-settle",
          jobId: job.jobId,
          factoryExecutionId: job.factoryExecutionId,
          providerId: "instabox-box5",
          providerType: "INSTABOX",
          executionModel: "PERSISTENT_WORKER",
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
          metrics: { startupTimeMs: 10, executionTimeMs: 5000, transferTimeMs: 90, totalTimeMs: 5100 },
        },
        failovers: [],
      })),
    } as any);

    const req = new NextRequest("http://127.0.0.1:3000/api/rendering/instabox/dispatch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer test-admin-secret",
      },
      body: JSON.stringify({
        jobId: "smoke-settle-fail-001",
        overseerCommandId: "ovr_real_cmd_003",
        topic: "Settle Failure Test",
        duration: 15,
      }),
    });

    const res = await dispatchPost(req);
    const json = await res.json();
    fs.rmSync(tmpFile, { force: true });

    expect(res.status).toBe(500);
    expect(json.success).toBe(false);
    expect(String(json.error)).toMatch(/Ledger write failure/i);
    expect(errorLogSpy).toHaveBeenCalled();
  });
});
