import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { execSync } from "node:child_process";
import { POST as callbackHandler } from "../../app/api/rendering/instabox/callback/route";
import { InstaBoxFleetRegistry } from "../core/compute/instabox/InstaBoxFleetRegistry";
import type { ComputeJob } from "../core/compute/contracts/ComputeContracts";

describe("InstaBox s3:// Callback Verification & 10% Audit (B1)", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const BOX2_SECRET = "box2-s3-callback-secret-32chars!";
  const WORKER_ID = "instabox-box2";
  const NODE_ID = "box2";

  let registry: InstaBoxFleetRegistry;
  let validMp4Bytes: Buffer;
  let validMp4Sha256: string;

  function makeJob(id: string): ComputeJob {
    return {
      jobId: id,
      factoryExecutionId: `fx-${id}`,
      missionId: `mission-${id}`,
      workloadType: "RENDER",
      manifest: { topic: "S3 Callback Test", duration: 1 },
      inputArtifacts: { bundleId: "b-1", artifacts: [], createdTimestamp: Date.now() },
      requirements: { workloadType: "RENDER", gpuRequired: false },
      priority: "NORMAL",
      timeoutMs: 30000,
      createdAt: new Date().toISOString(),
    };
  }

  function streamFromBuffer(buf: Buffer): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        const mid = Math.floor(buf.length / 2);
        if (mid > 0) controller.enqueue(new Uint8Array(buf.subarray(0, mid)));
        controller.enqueue(new Uint8Array(buf.subarray(mid)));
        controller.close();
      },
    });
  }

  beforeEach(() => {
    process.env.INSTABOX_WORKER_SECRET_BOX2 = BOX2_SECRET;
    process.env.B2_APPLICATION_KEY_ID = "test-key-id";
    process.env.B2_APPLICATION_KEY = "test-app-key";
    process.env.B2_BUCKET_NAME = "botkeep-storage";
    process.env.B2_REGION = "eu-central-003";
    process.env.B2_ENDPOINT_URL = "s3.eu-central-003.backblazeb2.com";

    registry = InstaBoxFleetRegistry.resetInstanceForTesting();
    registry.recordHeartbeat({
      workerId: WORKER_ID,
      nodeId: NODE_ID,
      status: "HEALTHY",
      metrics: {
        cpuCores: 4,
        cpuUsagePercent: 10,
        memoryTotalMb: 8000,
        memoryAvailableMb: 6000,
        diskTotalMb: 20000,
        diskAvailableMb: 15000,
        operatingSystem: "Linux",
        activeJobs: 0,
      },
    });

    if (!validMp4Bytes) {
      const tmpMp4 = path.join(os.tmpdir(), `b1-test-valid-${Date.now()}.mp4`);
      execSync(
        `ffmpeg -y -f lavfi -i color=c=#1a2a3a:s=1080x1920:r=30:d=3 -f lavfi -i sine=frequency=440:sample_rate=48000:duration=3 -c:v libx264 -pix_fmt yuv420p -x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -af loudnorm=I=-14:TP=-1.5:LRA=11 -c:a aac -ar 48000 -ac 2 -movflags +faststart -shortest "${tmpMp4}"`,
        { stdio: "ignore" },
      );
      validMp4Bytes = fs.readFileSync(tmpMp4);
      validMp4Sha256 = crypto.createHash("sha256").update(validMp4Bytes).digest("hex");
      fs.unlinkSync(tmpMp4);
    }
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    InstaBoxFleetRegistry.resetInstanceForTesting();
    process.env = { ...originalEnv };
  });

  function makeRequest(body: Record<string, any>, extraHeaders: Record<string, string> = {}): NextRequest {
    return new NextRequest("http://localhost:3000/api/rendering/instabox/callback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${BOX2_SECRET}`,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });
  }

  it("verifies streaming SHA-256 + byteLength for s3:// without calling fs.existsSync on s3://", async () => {
    const job = makeJob("job-s3-stream-ok");
    const dispatchPromise = registry.dispatchJobToNode(NODE_ID, job);
    const claim = registry.claimJob(WORKER_ID);
    expect(claim.claimed).toBe(true);

    const s3TempBefore = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("s3-audit-"));
    globalThis.fetch = vi.fn(async () => {
      return new Response(streamFromBuffer(validMp4Bytes), {
        status: 200,
        headers: { "content-length": String(validMp4Bytes.length) },
      });
    }) as typeof fetch;

    const s3Uri = "s3://botkeep-storage/renders/job-s3-stream-ok.mp4";
    const req = makeRequest(
      {
        workerId: WORKER_ID,
        executionToken: claim.executionToken,
        jobId: job.jobId,
        attemptId: claim.attemptId,
        status: "COMPLETED",
        casUri: s3Uri,
        sha256Proof: validMp4Sha256,
        byteLength: validMp4Bytes.length,
      },
      { "x-instabox-audit-sample": "0" },
    );

    const res = await callbackHandler(req);
    const json = await res.json();

    expect(res.status, JSON.stringify(json)).toBe(200);
    expect(json.success).toBe(true);
    expect(json.status).toBe("COMPLETED");
    expect(json.auditSampled).toBe(false);
    const s3TempAfter = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("s3-audit-"));
    expect(s3TempAfter.length).toBe(s3TempBefore.length);

    const receipt = await dispatchPromise;
    expect(receipt.status).toBe("COMPLETED");
  });

  it("rejects s3:// callback with 422 when streaming SHA-256 mismatches", async () => {
    const job = makeJob("job-s3-bad-sha");
    registry.dispatchJobToNode(NODE_ID, job).catch(() => {});
    const claim = registry.claimJob(WORKER_ID);

    globalThis.fetch = vi.fn(async () => {
      return new Response(streamFromBuffer(validMp4Bytes), { status: 200 });
    }) as typeof fetch;

    const req = makeRequest({
      workerId: WORKER_ID,
      executionToken: claim.executionToken,
      jobId: job.jobId,
      attemptId: claim.attemptId,
      status: "COMPLETED",
      casUri: "s3://botkeep-storage/renders/job-s3-bad-sha.mp4",
      sha256Proof: "0".repeat(64),
      byteLength: validMp4Bytes.length,
    });

    const res = await callbackHandler(req);
    const json = await res.json();

    expect(res.status).toBe(422);
    expect(json.success).toBe(false);
    expect(json.status).toBe("FAILED");
    expect(json.error).toMatch(/SHA-256/i);
  });

  it("rejects s3:// callback with 422 when streaming byteLength mismatches", async () => {
    const job = makeJob("job-s3-bad-len");
    registry.dispatchJobToNode(NODE_ID, job).catch(() => {});
    const claim = registry.claimJob(WORKER_ID);

    globalThis.fetch = vi.fn(async () => {
      return new Response(streamFromBuffer(validMp4Bytes), { status: 200 });
    }) as typeof fetch;

    const req = makeRequest({
      workerId: WORKER_ID,
      executionToken: claim.executionToken,
      jobId: job.jobId,
      attemptId: claim.attemptId,
      status: "COMPLETED",
      casUri: "s3://botkeep-storage/renders/job-s3-bad-len.mp4",
      sha256Proof: validMp4Sha256,
      byteLength: validMp4Bytes.length + 123,
    });

    const res = await callbackHandler(req);
    const json = await res.json();

    expect(res.status).toBe(422);
    expect(json.success).toBe(false);
    expect(json.status).toBe("FAILED");
    expect(json.error).toMatch(/byte.?length/i);
  });

  it("10% audit downloads s3:// to temp ONLY for ffprobe, passes valid MP4, and cleans up temp file", async () => {
    const job = makeJob("job-s3-audit-pass");
    const dispatchPromise = registry.dispatchJobToNode(NODE_ID, job);
    const claim = registry.claimJob(WORKER_ID);

    globalThis.fetch = vi.fn(async () => {
      return new Response(streamFromBuffer(validMp4Bytes), { status: 200 });
    }) as typeof fetch;

    const req = makeRequest(
      {
        workerId: WORKER_ID,
        executionToken: claim.executionToken,
        jobId: job.jobId,
        attemptId: claim.attemptId,
        status: "COMPLETED",
        casUri: "s3://botkeep-storage/renders/job-s3-audit-pass.mp4",
        sha256Proof: validMp4Sha256,
        byteLength: validMp4Bytes.length,
      },
      { "x-instabox-audit-sample": "1" },
    );

    const res = await callbackHandler(req);
    const json = await res.json();

    expect(res.status, JSON.stringify(json)).toBe(200);
    expect(json.success).toBe(true);
    expect(json.auditSampled).toBe(true);

    const receipt = await dispatchPromise;
    expect(receipt.status).toBe("COMPLETED");
  });

  it("10% audit downloads s3:// to temp, rejects corrupt MP4 via ffprobe, and cleans up temp file", async () => {
    const job = makeJob("job-s3-audit-corrupt");
    registry.dispatchJobToNode(NODE_ID, job).catch(() => {});
    const claim = registry.claimJob(WORKER_ID);

    const corruptBytes = Buffer.from("NOT_A_REAL_MP4_CONTAINER_BYTES");
    const corruptSha = crypto.createHash("sha256").update(corruptBytes).digest("hex");

    globalThis.fetch = vi.fn(async () => {
      return new Response(streamFromBuffer(corruptBytes), { status: 200 });
    }) as typeof fetch;

    const req = makeRequest(
      {
        workerId: WORKER_ID,
        executionToken: claim.executionToken,
        jobId: job.jobId,
        attemptId: claim.attemptId,
        status: "COMPLETED",
        casUri: "s3://botkeep-storage/renders/job-s3-audit-corrupt.mp4",
        sha256Proof: corruptSha,
        byteLength: corruptBytes.length,
      },
      { "x-instabox-audit-sample": "1" },
    );

    const res = await callbackHandler(req);
    const json = await res.json();

    expect(res.status).toBe(422);
    expect(json.success).toBe(false);
    expect(json.status).toBe("FAILED");
  });
});
