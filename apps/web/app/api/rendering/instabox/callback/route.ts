import { NextRequest, NextResponse } from "next/server";
import * as crypto from "node:crypto";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { InstaBoxFleetRegistry } from "@/factoryos/core/compute/instabox/InstaBoxFleetRegistry";
import { ControlPlaneCircuitBreaker } from "@/factoryos/core/compute/instabox/ControlPlaneCircuitBreaker";
import { resolveCasArtifactForVerification } from "@/factoryos/core/compute/cas/artifactResolution";
import { RenderArtifactVerifier } from "@/factoryos/core/fabric/verification/RenderArtifactVerifier";
import { VerificationEngine } from "@/factoryos/core/verification/VerificationEngine";
import {
  shouldSampleS3Audit,
  verifyS3ObjectStream,
} from "@/factoryos/core/compute/cas/S3ObjectVerifier";
import { db } from "@/lib/firebase-admin";

const execFileAsync = promisify(execFile);

async function measureControlMedia(mp4Path: string): Promise<{
  lufs: number;
  dbtp: number;
  driftMs: number;
  frameCount: number;
  durationSec: number;
  faststart: boolean;
}> {
  const { stdout: probeOut } = await execFileAsync("ffprobe", [
    "-v", "error", "-count_frames",
    "-show_entries", "stream=codec_type,nb_read_frames,duration",
    "-show_entries", "format=duration",
    "-of", "json", mp4Path,
  ]);
  const data = JSON.parse(probeOut);
  const streams: any[] = data.streams || [];
  const v = streams.find((s) => s.codec_type === "video") || {};
  const a = streams.find((s) => s.codec_type === "audio") || {};
  const vDur = Number(v.duration || 0);
  const aDur = Number(a.duration || 0);
  const fDur = Number(data.format?.duration || vDur);
  const frameCount = Number(v.nb_read_frames || 0);
  const driftMs = Math.round(Math.abs(vDur - aDur) * 1000 * 100) / 100;

  const fh = await fs.promises.open(mp4Path, "r");
  const buf = Buffer.alloc(4096);
  try {
    await fh.read(buf, 0, 4096, 0);
  } finally {
    await fh.close();
  }
  const moovPos = buf.indexOf("moov");
  const mdatPos = buf.indexOf("mdat");
  const faststart = moovPos !== -1 && (mdatPos === -1 || moovPos < mdatPos);

  const { stderr: ebErr } = await execFileAsync("ffmpeg", [
    "-nostats", "-i", mp4Path, "-af", "ebur128=peak=true", "-f", "null", "-",
  ]);
  const lufsMatches = [...ebErr.matchAll(/I:\s*(-?\d+\.\d+)\s*LUFS/g)];
  const peakMatches = [...ebErr.matchAll(/Peak:\s*(-?\d+\.\d+)\s*dBFS/g)];
  if (!lufsMatches.length || !peakMatches.length) {
    throw new Error("ebur128 measurement failed during 10% control audit");
  }
  return {
    lufs: Number(lufsMatches[lufsMatches.length - 1][1]),
    dbtp: Number(peakMatches[peakMatches.length - 1][1]),
    driftMs,
    frameCount,
    durationSec: Math.round(fDur * 1000) / 1000,
    faststart,
  };
}

export async function POST(request: NextRequest) {
  let auditCleanup: (() => Promise<void>) | null = null;
  try {
    const registry = InstaBoxFleetRegistry.getInstance();

    const authHeader = request.headers.get("authorization") || "";
    const customHeader = request.headers.get("x-instabox-secret") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "") || customHeader;

    const body = await request.json().catch(() => ({}));
    const workerId = body.workerId || request.headers.get("x-instabox-worker-id");
    const executionToken = body.executionToken || request.headers.get("x-execution-token");

    // 1. Authenticate worker (supporting per-worker secret)
    if (!token || !registry.authenticateWorker(token, workerId)) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Invalid InstaBox worker credentials." },
        { status: 401 },
      );
    }
    const {
      jobId,
      status,
      attemptId,
      exitCode,
      sha256Proof,
      byteLength,
      casUri,
      metrics,
      stdoutSnippet,
      stderrSnippet,
      failureReason,
    } = body;

    if (
      !workerId ||
      !executionToken ||
      !jobId ||
      !status ||
      typeof attemptId !== "number" ||
      !Number.isInteger(attemptId) ||
      attemptId <= 0
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Missing or invalid required fields: workerId, executionToken, jobId, status, and positive integer attemptId.",
        },
        { status: 400 },
      );
    }

    // 2. Validate active lease, execution token, and identity
    const record = registry.getNodeRecordByWorkerId(workerId);
    const lease = record?.activeLease;
    if (!lease || lease.executionToken !== executionToken) {
      return NextResponse.json(
        { success: false, error: "Stale, duplicate, or unauthorized execution token." },
        { status: 409 },
      );
    }

    if (lease.workerId !== workerId) {
      return NextResponse.json(
        {
          success: false,
          error: `Worker identity mismatch: lease assigned to ${lease.workerId}, received ${workerId}.`,
        },
        { status: 409 },
      );
    }

    if (lease.jobId !== jobId) {
      return NextResponse.json(
        {
          success: false,
          error: `Mismatched jobId: lease is for ${lease.jobId}, received ${jobId}.`,
        },
        { status: 400 },
      );
    }

    const executionId = body.executionId || request.headers.get("x-execution-id");
    if (executionId && lease.executionId && executionId !== lease.executionId) {
      return NextResponse.json(
        {
          success: false,
          error: `Execution ID mismatch: lease is for ${lease.executionId}, received ${executionId}.`,
        },
        { status: 409 },
      );
    }

    if (lease.leaseExpiresAt) {
      const expiresAt = new Date(lease.leaseExpiresAt).getTime();
      if (Date.now() > expiresAt) {
        return NextResponse.json(
          {
            success: false,
            error: `Lease expired at ${lease.leaseExpiresAt}. Current time is ${new Date().toISOString()}.`,
          },
          { status: 409 },
        );
      }
    }

    if (attemptId !== lease.attemptId) {
      const relation = attemptId < lease.attemptId ? "stale" : "superseded/invalid";
      return NextResponse.json(
        {
          success: false,
          error: `Callback attempt ${attemptId} rejected (${relation}); exact expected attempt ID is ${lease.attemptId}.`,
        },
        { status: 409 },
      );
    }

    // 3. Handle DLQ and FAILED status
    const breaker = ControlPlaneCircuitBreaker.getInstance();
    if (status === "DLQ") {
      const reason = failureReason || "Worker exhausted retry budget and routed job to DLQ";
      const dlqReceipt = registry.dlqActiveJob(
        workerId,
        executionToken,
        reason,
        (body.dlqBundle && typeof body.dlqBundle === "object" ? body.dlqBundle : {}) as Record<string, unknown>,
      );
      breaker.recordFailure();
      return NextResponse.json({
        success: true,
        jobId,
        status: "DLQ",
        failureReason: reason,
        receiptId: dlqReceipt.receiptId,
        dlqRecorded: Boolean(registry.getDlqRecord(jobId)),
      });
    }

    if (status !== "RENDER_SUCCEEDED" && status !== "COMPLETED") {
      const reason = failureReason || `Worker reported failure with exit code ${exitCode ?? 1}`;
      const failReceipt = registry.failActiveJob(workerId, executionToken, reason);
      breaker.recordFailure();
      return NextResponse.json({
        success: true,
        jobId,
        status: "FAILED",
        failureReason: reason,
        receiptId: failReceipt.receiptId,
      });
    }

    // 4. Trust boundary: CAS URI, SHA-256 proof, streamed byte length
    if (!casUri || !sha256Proof) {
      const reason = "Completion callback missing physical CAS URI or SHA-256 proof.";
      registry.failActiveJob(workerId, executionToken, reason);
      return NextResponse.json({ success: false, status: "FAILED", error: reason }, { status: 422 });
    }

    const isS3Uri = typeof casUri === "string" && casUri.startsWith("s3://");
    const manifest = lease.job.manifest || {};
    const requiresF07Gate =
      manifest?.backend === "html_chromium" ||
      manifest?.localRenderIntent?.backend === "html_chromium" ||
      body.requireF07 === true ||
      Boolean(body.narrationStemPath);
    const narrationStemPath =
      typeof body.narrationStemPath === "string" && body.narrationStemPath.trim()
        ? body.narrationStemPath.trim()
        : undefined;

    if (isS3Uri) {
      const jobTier =
        (typeof manifest.tier === "string" ? manifest.tier : undefined) ||
        (typeof manifest.plan === "string" ? manifest.plan : undefined) ||
        (lease.job.priority === "CRITICAL" ? "flagship" : undefined);
      const auditSampled = shouldSampleS3Audit(
        jobId,
        request.headers.get("x-instabox-audit-sample"),
        jobTier,
      );
      const s3Verify = await verifyS3ObjectStream({
        s3Uri: casUri,
        expectedSha256: sha256Proof,
        expectedByteLength: typeof byteLength === "number" ? byteLength : undefined,
        downloadToTemp: auditSampled || requiresF07Gate,
        jobId,
      });

      if (!s3Verify.ok) {
        const reason = s3Verify.error || `S3 digest mismatch for ${casUri}`;
        registry.failActiveJob(workerId, executionToken, reason);
        return NextResponse.json(
          { success: false, status: "FAILED", error: reason },
          { status: 422 },
        );
      }

      const verifiedByteLength = s3Verify.actualByteLength ?? byteLength ?? 0;

      let s3F07Receipt: Record<string, any> | undefined;
      if ((auditSampled || requiresF07Gate) && s3Verify.tempFilePath) {
        const tempFilePath = s3Verify.tempFilePath;
        try {
          const verifier = new RenderArtifactVerifier();
          const verificationEvidence = await verifier.verify({
            artifact: {
              artifactId: `cas_${sha256Proof.substring(0, 16)}`,
              role: "output_mp4",
              sha256: sha256Proof,
              byteLength: verifiedByteLength,
              mimeType: "video/mp4",
              uri: tempFilePath,
            },
            approvedRoots: [
              os.tmpdir(),
              path.dirname(tempFilePath),
              ...(narrationStemPath ? [path.dirname(narrationStemPath)] : []),
              process.cwd(),
            ],
            ...(narrationStemPath ? { narrationStemPath } : {}),
            expected: {
              width: 1080,
              height: 1920,
              fps: 30,
              videoCodec: "h264",
              audioCodec: "aac",
              requireAudio: true,
              ...(requiresF07Gate
                ? {
                    platform: "youtube_shorts" as const,
                    verifyLoudness: true,
                    verifySafeArea: true,
                    verifyAudioActivity: true,
                    verifyKeyframes: true,
                    ...((() => {
                      const receipts =
                        manifest?.visualSafetyReceipts ||
                        manifest?.localRenderIntent?.metadata?.visualSafetyReceipts;
                      return Array.isArray(receipts) ? { visualSafetyReceipts: receipts } : {};
                    })()),
                  }
                : {}),
            },
          });

          if (verificationEvidence.status !== "PASS") {
            const failures = [verificationEvidence.failureReason || "Container/F07 check failed"];
            const reason = `F07 quarantine rejected: ${failures[0]}`;
            registry.failActiveJob(workerId, executionToken, reason);
            if (db) {
              try {
                await db.collection("videos").doc(jobId).set(
                  { status: "failed", videoUrl: null, f07Status: "FAIL", f07Failures: failures, updatedAt: new Date() },
                  { merge: true },
                );
              } catch {}
            }
            return NextResponse.json(
              {
                success: false,
                status: requiresF07Gate ? "REJECTED_BY_F07" : "FAILED",
                failures,
                error: reason,
                verificationEvidence,
              },
              { status: 422 },
            );
          }
          s3F07Receipt = verificationEvidence as Record<string, any>;

          const f07Audit = await VerificationEngine.auditMediaArtifact({
            jobId,
            videoUrl: tempFilePath,
            scriptText: manifest.topic || "InstaBox Video Render",
            sceneCount: Array.isArray(manifest.scenes) ? manifest.scenes.length : 1,
          });

          if (!f07Audit.passed || f07Audit.overallStatus !== "PASSED") {
            const failureList = f07Audit.failures?.length
              ? f07Audit.failures.join("; ")
              : "F07 media verification gate failed";
            const reason = `F07 media verification failed: ${failureList}`;
            registry.failActiveJob(workerId, executionToken, reason);
            return NextResponse.json(
              {
                success: false,
                status: "FAILED",
                error: reason,
                f07Audit,
              },
              { status: 422 },
            );
          }
        } finally {
          if (fs.existsSync(tempFilePath)) {
            try {
              fs.unlinkSync(tempFilePath);
            } catch {
              // Best-effort temp cleanup
            }
          }
        }
      }

      breaker.recordSuccess();
      const receipt = registry.completeActiveJob(workerId, executionToken, {
        exitCode: exitCode ?? 0,
        sha256Proof,
        byteLength: verifiedByteLength,
        casUri,
        metrics,
        stdoutSnippet,
        stderrSnippet,
      });

      if (s3F07Receipt) {
        try {
          const { saveJobManifest } = await import("@/lib/jobs-history");
          await saveJobManifest(jobId, {
            status: "completed",
            videoUrl: `/api/media/video/${jobId}`,
            downloadUrl: `/api/media/video/${jobId}`,
            localVideoPath: casUri,
            casUri,
            sha256: sha256Proof,
            artifactSha256: sha256Proof,
            workerId,
            attemptId: attemptId ?? null,
            f07Receipt: s3F07Receipt,
          } as any);
        } catch {}
      }

      return NextResponse.json({
        success: true,
        jobId,
        status: "COMPLETED",
        receiptId: receipt.receiptId,
        sha256Proof,
        casUri,
        videoUrl: casUri,
        ...(s3F07Receipt ? { f07Receipt: s3F07Receipt } : {}),
        sampled: auditSampled,
      });
    }

    // Seeded 10% control-side audit (also decides whether physical bytes are needed)
    const sampleHash = crypto.createHash("sha256").update(String(jobId)).digest().readUInt32BE(0);
    const isSampled = sampleHash % 10 === 0;

    let localArtifactPath: string;
    let artifactByteLength: number;
    try {
      const resolved = await resolveCasArtifactForVerification({
        casUri,
        sha256: sha256Proof,
        byteLength: typeof byteLength === "number" ? byteLength : undefined,
        needLocalCopy: isSampled || requiresF07Gate,
      });
      localArtifactPath = resolved.localPath;
      artifactByteLength = resolved.byteLength;
      auditCleanup = resolved.cleanup;
    } catch (err: any) {
      const reason = err?.message || `Physical artifact could not be verified at ${casUri}`;
      registry.failActiveJob(workerId, executionToken, reason);
      return NextResponse.json({ success: false, status: "FAILED", error: reason }, { status: 422 });
    }

    // 5. Accept & validate worker-reported edge measurements
    const wm = (metrics && typeof metrics === "object" ? metrics : {}) as Record<string, any>;
    if (wm.degraded_tts === true) {
      const reason = "Worker reported degraded_tts=true; rejecting.";
      registry.failActiveJob(workerId, executionToken, reason);
      return NextResponse.json({ success: false, status: "FAILED", error: reason }, { status: 422 });
    }
    const wLufs = Number(wm.lufs);
    const wDbtp = Number(wm.dbtp);
    const wDrift = Number(wm.driftMs);
    const wFrames = Number(wm.frameCount);
    const wDur = Number(wm.durationSec);
    const wFaststart = wm.faststart;

    if (
      !Number.isFinite(wLufs) ||
      !Number.isFinite(wDbtp) ||
      !Number.isFinite(wDrift) ||
      !Number.isFinite(wFrames) ||
      !Number.isFinite(wDur) ||
      typeof wFaststart !== "boolean"
    ) {
      const reason = `Missing edge media metrics from worker ${workerId}: ${JSON.stringify(wm)}`;
      registry.failActiveJob(workerId, executionToken, reason);
      return NextResponse.json({ success: false, status: "FAILED", error: reason }, { status: 422 });
    }

    if (
      Math.abs(wLufs - (-14.0)) > 1.0 ||
      wDbtp > -1.0 ||
      wDrift > 40.0 ||
      wFrames <= 0 ||
      wDur <= 0 ||
      !wFaststart
    ) {
      const reason = `Worker edge metrics violated locked bounds: lufs=${wLufs}, dbtp=${wDbtp}, driftMs=${wDrift}, frames=${wFrames}, faststart=${wFaststart}`;
      registry.failActiveJob(workerId, executionToken, reason);
      return NextResponse.json({ success: false, status: "FAILED", error: reason }, { status: 422 });
    }

    // 6. Control-side F07 Quarantine -> Promote gate (always enforced for V2/html_chromium; 10% sampled otherwise)
    let sampleMatch: boolean | null = null;
    let f07Receipt: Record<string, any> | undefined;

    if (isSampled || requiresF07Gate) {
      console.log(`[F07Gate] Verifying jobId=${jobId} workerId=${workerId} sampled=${isSampled} requiresF07=${requiresF07Gate}`);
      const verifier = new RenderArtifactVerifier();
      const verificationEvidence = await verifier.verify({
        artifact: {
          artifactId: `cas_${sha256Proof.substring(0, 16)}`,
          role: "output_mp4",
          sha256: sha256Proof,
          byteLength: artifactByteLength,
          mimeType: "video/mp4",
          uri: localArtifactPath,
        },
        approvedRoots: [
          process.cwd(),
          path.dirname(localArtifactPath),
          ...(narrationStemPath ? [path.dirname(narrationStemPath)] : []),
          path.join(process.cwd(), "data"),
          path.join(process.cwd(), "apps", "web", "data"),
        ],
        ...(narrationStemPath ? { narrationStemPath } : {}),
        expected: {
          width: 1080,
          height: 1920,
          fps: 30,
          videoCodec: "h264",
          audioCodec: "aac",
          requireAudio: true,
          ...(requiresF07Gate
            ? {
                platform: "youtube_shorts" as const,
                verifyLoudness: true,
                verifySafeArea: true,
                verifyAudioActivity: true,
                verifyKeyframes: true,
              }
            : {}),
        },
      });

      if (verificationEvidence.status !== "PASS") {
        const failures = [verificationEvidence.failureReason || "Container/F07 check failed"];
        const reason = `F07 quarantine rejected (${workerId}): ${failures[0]}`;
        if (isSampled) {
          registry.markNodeSuspect(workerId, reason);
        }
        registry.failActiveJob(workerId, executionToken, reason);
        if (db) {
          try {
            await db.collection("videos").doc(jobId).set(
              { status: "failed", videoUrl: null, f07Status: "FAIL", f07Failures: failures, updatedAt: new Date() },
              { merge: true },
            );
          } catch {}
        }
        return NextResponse.json(
          {
            success: false,
            status: requiresF07Gate ? "REJECTED_BY_F07" : "FAILED",
            failures,
            error: reason,
            verificationEvidence,
            sampled: isSampled,
            sampleMatch: false,
          },
          { status: 422 },
        );
      }
      f07Receipt = verificationEvidence as Record<string, any>;

      if (isSampled) {
        const f07Audit = await VerificationEngine.auditMediaArtifact({
          jobId,
          videoUrl: localArtifactPath,
          scriptText: manifest.topic || "InstaBox Video Render",
          sceneCount: Array.isArray(manifest.scenes) ? manifest.scenes.length : 1,
        });

        if (!f07Audit.passed || f07Audit.overallStatus !== "PASSED") {
          const failureList = f07Audit.failures?.length ? f07Audit.failures.join("; ") : "F07 failed";
          const reason = `Audit10% F07 rejected (${workerId}): ${failureList}`;
          registry.markNodeSuspect(workerId, reason);
          registry.failActiveJob(workerId, executionToken, reason);
          return NextResponse.json(
            { success: false, status: "FAILED", error: reason, sampled: true, sampleMatch: false },
            { status: 422 },
          );
        }

        const ctrl = await measureControlMedia(localArtifactPath);
        const mismatch =
          Math.abs(ctrl.lufs - wLufs) > 0.25 ||
          Math.abs(ctrl.dbtp - wDbtp) > 0.25 ||
          Math.abs(ctrl.driftMs - wDrift) > 5.0 ||
          ctrl.frameCount !== wFrames ||
          ctrl.faststart !== wFaststart;

        if (mismatch) {
          const reason = `Audit10% MISMATCH (${workerId}): worker=${JSON.stringify({ lufs: wLufs, dbtp: wDbtp, driftMs: wDrift, frameCount: wFrames, faststart: wFaststart })} vs control=${JSON.stringify(ctrl)}`;
          registry.markNodeSuspect(workerId, reason);
          registry.failActiveJob(workerId, executionToken, reason);
          return NextResponse.json(
            { success: false, status: "FAILED", error: reason, sampled: true, sampleMatch: false },
            { status: 422 },
          );
        }
        sampleMatch = true;
      }
    }

    // 7. Verification Succeeded: Mark COMPLETED
    breaker.recordSuccess();
    const receipt = registry.completeActiveJob(workerId, executionToken, {
      exitCode: exitCode ?? 0,
      sha256Proof,
      byteLength: artifactByteLength,
      casUri,
      metrics,
      edgeAudit: {
        sampled: isSampled,
        sampleMatch,
        workerMetrics: {
          lufs: wLufs,
          dbtp: wDbtp,
          driftMs: wDrift,
          frameCount: wFrames,
          durationSec: wDur,
          faststart: wFaststart,
          degraded_tts: Boolean(wm.degraded_tts),
          tts_engine: wm.tts_engine || "kokoro",
        },
      },
      stdoutSnippet,
      stderrSnippet,
    });

    if (f07Receipt) {
      try {
        const { saveJobManifest } = await import("@/lib/jobs-history");
        await saveJobManifest(jobId, {
          status: "completed",
          videoUrl: `/api/media/video/${jobId}`,
          downloadUrl: `/api/media/video/${jobId}`,
          localVideoPath: casUri,
          casUri,
          sha256: sha256Proof,
          artifactSha256: sha256Proof,
          workerId,
          attemptId: attemptId ?? null,
          f07Receipt,
        } as any);
      } catch {}
    }

    return NextResponse.json({
      success: true,
      jobId,
      status: "COMPLETED",
      receiptId: receipt.receiptId,
      casUri,
      sha256: sha256Proof,
      videoUrl: casUri,
      ...(f07Receipt ? { f07Receipt } : {}),
      sampled: isSampled,
      sampleMatch,
    });
  } catch (err: any) {
    console.error("[Callback Error]", err);
    return NextResponse.json(
      { success: false, error: err.message || "Internal server error" },
      { status: 500 },
    );
  } finally {
    if (auditCleanup) {
      try {
        await auditCleanup();
      } catch {}
    }
  }
}
