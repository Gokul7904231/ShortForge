import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { NextRequest } from "next/server";
import { POST as callbackHandler } from "../../app/api/rendering/instabox/callback/route";
import { InstaBoxFleetRegistry } from "../core/compute/instabox/InstaBoxFleetRegistry";
import { resolveCasArtifactForVerification } from "../core/compute/cas/artifactResolution";
import type { ComputeJob } from "../core/compute/contracts/ComputeContracts";

const BOX2_SECRET = "box2-specific-secret-key-32chars";
const WORKER_ID = "instabox-box2";
const NODE_ID = "box2";
const BUCKET = "botkeep-storage";
const ENDPOINT = "https://s3.eu-central-003.backblazeb2.com";

function isSampledJob(jobId: string): boolean {
  return crypto.createHash("sha256").update(String(jobId)).digest().readUInt32BE(0) % 10 === 0;
}

function findJobId(sampled: boolean): string {
  for (let i = 0; i < 5000; i++) {
    const id = `job-s3-${sampled ? "sampled" : "plain"}-${i}`;
    if (isSampledJob(id) === sampled) return id;
  }
  throw new Error("could not find job id with the requested sampling bucket");
}

describe("S3 CAS completion callback (B2/s3:// trust boundary)", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let registry: InstaBoxFleetRegistry;
  let tmpRoot: string;

  function makeJob(id: string): ComputeJob {
    return {
      jobId: id,
      factoryExecutionId: "fx-s3-cb",
      missionId: "mission-s3-cb",
      workloadType: "RENDER",
      manifest: { topic: "S3 CAS Callback Test", duration: 1 },
      inputArtifacts: { bundleId: "b-s3", artifacts: [], createdTimestamp: Date.now() },
      requirements: { workloadType: "RENDER", gpuRequired: false },
      priority: "NORMAL",
      timeoutMs: 30000,
      createdAt: new Date().toISOString(),
    };
  }

  function makeRequest(body: Record<string, any>): NextRequest {
    return new NextRequest("http://localhost:3000/api/rendering/instabox/callback", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${BOX2_SECRET}` },
      body: JSON.stringify(body),
    });
  }

  function validWorkerMetrics() {
    return { lufs: -14.0, dbtp: -2.0, driftMs: 0, frameCount: 30, durationSec: 1, faststart: true, tts_engine: "kokoro" };
  }

  function stubGet(payload: Buffer) {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method || "GET").toUpperCase();
      if (method !== "GET") return new Response("unexpected", { status: 500 });
      const url = typeof input === "string" ? input : input.toString();
      if (!url.startsWith(`${ENDPOINT}/${BUCKET}/cas/`)) return new Response("not found", { status: 404 });
      return new Response(payload, { status: 200 });
    }) as typeof fetch;
  }

  async function claim(jobId: string) {
    registry.dispatchJobToNode(NODE_ID, makeJob(jobId)).catch(() => {});
    const claim = registry.claimJob(WORKER_ID);
    expect(claim.claimed).toBe(true);
    return claim;
  }

  beforeEach(() => {
    process.env.INSTABOX_WORKER_SECRET_BOX2 = BOX2_SECRET;
    process.env.CAS_DRIVER = "s3";
    process.env.B2_ENDPOINT_URL = ENDPOINT;
    process.env.B2_BUCKET_NAME = BUCKET;
    process.env.B2_REGION = "eu-central-003";
    process.env.B2_APPLICATION_KEY_ID = "test-key-id";
    process.env.B2_APPLICATION_KEY = "test-secret-key";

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
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-s3-cb-"));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    InstaBoxFleetRegistry.resetInstanceForTesting();
    process.env = { ...originalEnv };
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("accepts an s3:// completion callback by streaming SHA-256 + byte length (no fs.existsSync)", async () => {
    const jobId = findJobId(false);
    const claimHandle = await claim(jobId);

    const payload = Buffer.from("shortforge-s3-callback-bytes");
    const sha256 = crypto.createHash("sha256").update(payload).digest("hex");
    const casUri = `s3://${BUCKET}/cas/${sha256.slice(0, 2)}/${sha256}.mp4`;
    stubGet(payload);

    const res = await callbackHandler(
      makeRequest({
        workerId: WORKER_ID,
        executionToken: claimHandle.executionToken,
        executionId: claimHandle.executionId,
        jobId,
        attemptId: 1,
        status: "RENDER_SUCCEEDED",
        sha256Proof: sha256,
        byteLength: payload.length,
        casUri,
        metrics: validWorkerMetrics(),
      }),
    );

    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.status).toBe("COMPLETED");
    expect(json.casUri).toBe(casUri);
    expect(json.sampled).toBe(false);
  });

  it("fails closed with 422 when the s3 object byte length differs from the worker report", async () => {
    const jobId = findJobId(false);
    const claimHandle = await claim(jobId);

    const payload = Buffer.from("shortforge-s3-length-mismatch");
    const sha256 = crypto.createHash("sha256").update(payload).digest("hex");
    const casUri = `s3://${BUCKET}/cas/${sha256.slice(0, 2)}/${sha256}.mp4`;
    stubGet(payload);

    const res = await callbackHandler(
      makeRequest({
        workerId: WORKER_ID,
        executionToken: claimHandle.executionToken,
        executionId: claimHandle.executionId,
        jobId,
        attemptId: 1,
        status: "RENDER_SUCCEEDED",
        sha256Proof: sha256,
        byteLength: payload.length + 1,
        casUri,
        metrics: validWorkerMetrics(),
      }),
    );

    const json = await res.json();
    expect(res.status).toBe(422);
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/byte length|byte-length/i);
  });

  it("fails closed with 422 when the s3 object digest differs from the worker proof", async () => {
    const jobId = findJobId(false);
    const claimHandle = await claim(jobId);

    const payload = Buffer.from("shortforge-s3-digest-mismatch");
    const declaredSha = "b".repeat(64);
    const casUri = `s3://${BUCKET}/cas/${declaredSha.slice(0, 2)}/${declaredSha}.mp4`;
    stubGet(payload);

    const res = await callbackHandler(
      makeRequest({
        workerId: WORKER_ID,
        executionToken: claimHandle.executionToken,
        executionId: claimHandle.executionId,
        jobId,
        attemptId: 1,
        status: "RENDER_SUCCEEDED",
        sha256Proof: declaredSha,
        byteLength: payload.length,
        casUri,
        metrics: validWorkerMetrics(),
      }),
    );

    const json = await res.json();
    expect(res.status).toBe(422);
    expect(json.error).toMatch(/digest mismatch|SHA-256 mismatch/i);
  });

  it("downloads to a temp file only when a local copy is needed for the audit", async () => {
    const payload = Buffer.from("shortforge-s3-audit-download");
    const sha256 = crypto.createHash("sha256").update(payload).digest("hex");
    const casUri = `s3://${BUCKET}/cas/${sha256.slice(0, 2)}/${sha256}.mp4`;
    stubGet(payload);

    const streaming = await resolveCasArtifactForVerification({
      casUri,
      sha256,
      byteLength: payload.length,
      needLocalCopy: false,
      tmpDir: path.join(tmpRoot, "plain"),
    });
    expect(streaming.localPath).toBe(casUri);
    expect(streaming.byteLength).toBe(payload.length);
    expect(fs.existsSync(path.join(tmpRoot, "plain"))).toBe(false);
    await streaming.cleanup();

    const auditDir = path.join(tmpRoot, "audit");
    const downloaded = await resolveCasArtifactForVerification({
      casUri,
      sha256,
      byteLength: payload.length,
      needLocalCopy: true,
      tmpDir: auditDir,
    });
    expect(downloaded.localPath.startsWith(auditDir)).toBe(true);
    expect(fs.existsSync(downloaded.localPath)).toBe(true);
    expect(fs.readFileSync(downloaded.localPath).equals(payload)).toBe(true);
    expect(downloaded.byteLength).toBe(payload.length);

    await downloaded.cleanup();
    expect(fs.existsSync(downloaded.localPath)).toBe(false);
  });
});
