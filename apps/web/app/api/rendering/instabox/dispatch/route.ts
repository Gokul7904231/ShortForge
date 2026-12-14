import { NextRequest, NextResponse } from "next/server";
import { AUTH_RATE_LIMITS, enforceApiRateLimit, getClientIp } from "@/lib/auth/rate-limiter";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { InstaBoxFleetRegistry } from "@/factoryos/core/compute/instabox/InstaBoxFleetRegistry";
import { ControlPlaneCircuitBreaker } from "@/factoryos/core/compute/instabox/ControlPlaneCircuitBreaker";
import { ComputeGateway } from "@/factoryos/core/compute/gateway/ComputeGateway";
import { ContentAddressedStore } from "@/factoryos/core/compute/cas/ContentAddressedStore";
import { S3CasDriver } from "@/factoryos/core/compute/cas/S3CasDriver";
import { getTreasuryRuntime } from "@/factoryos/core/treasury/TreasuryRuntime";
import { computeTreasuryExecutionScopeDigest } from "@/factoryos/core/treasury/TreasuryScope";
import type { TreasuryConsumption } from "@/factoryos/core/treasury/TreasuryContracts";
import { RenderArtifactVerifier } from "@/factoryos/core/fabric/verification/RenderArtifactVerifier";
import { VerificationEngine } from "@/factoryos/core/verification/VerificationEngine";
import type { ComputeJob, ExecutionReceipt } from "@/factoryos/core/compute/contracts/ComputeContracts";
import {
  isAllowedInstaBoxWorkerNode,
  type InstaBoxWorkerNodeId,
} from "@/factoryos/core/compute/instabox/InstaBoxContracts";
import { ensureWorkerCapacity } from "@/factoryos/core/compute/instabox/workerWake";
import { KOKORO_NARRATOR_VOICES } from "@/lib/kokoro-voices";

const ALLOWED_VOICES = new Set<string>(KOKORO_NARRATOR_VOICES);
const DEFAULT_VOICE_ID = "af_heart";

function computeInstaBoxRenderSettlement(
  receipt: ExecutionReceipt,
  reservationId: string,
): TreasuryConsumption {
  const totalTimeMs = receipt.metrics?.totalTimeMs;
  if (typeof totalTimeMs !== "number" || !Number.isFinite(totalTimeMs) || totalTimeMs <= 0) {
    throw new Error(
      `[InstaBox Dispatch] Cannot settle Treasury reservation ${reservationId}: measured receipt.metrics.totalTimeMs is required`,
    );
  }
  const hourlyUsd = Number(process.env.INSTABOX_COMPUTE_USD_PER_HOUR ?? 0);
  if (!Number.isFinite(hourlyUsd) || hourlyUsd < 0) {
    throw new Error("[InstaBox Dispatch] Invalid INSTABOX_COMPUTE_USD_PER_HOUR pricing rate");
  }
  const billableHours = totalTimeMs / 3_600_000;
  const actualCostUsd = Math.round(billableHours * hourlyUsd * 1_000_000) / 1_000_000;
  const actualCapacityUnits = Math.max(1, Math.ceil(totalTimeMs / 1000));
  return {
    reservationId,
    actualCostUsd,
    actualCapacityUnits,
    actualDurationMs: totalTimeMs,
    executionEvidenceId: receipt.receiptId,
    verificationReceiptId:
      (receipt as { artifactVerification?: { verifierId?: string } }).artifactVerification?.verifierId ||
      receipt.sha256Proof ||
      receipt.receiptId,
    verified: true,
    measuredAt: new Date().toISOString(),
  };
}

export const dynamic = "force-dynamic";

function enforceControlPlaneIpAllowlist(request: NextRequest): NextResponse | null {
  const rawAllowlist = (process.env.INSTABOX_CONTROL_PLANE_ALLOWED_IPS || "").trim();
  if (!rawAllowlist) return null;
  const allowedIps = rawAllowlist
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);
  if (allowedIps.length === 0) return null;

  const clientIp = getClientIp(request);
  if (!allowedIps.includes(clientIp)) {
    return NextResponse.json(
      {
        success: false,
        error: "Forbidden: Client IP not authorized for control plane access.",
        code: "IP_NOT_ALLOWED",
      },
      { status: 403 },
    );
  }
  return null;
}

interface AsyncDispatchRecord {
  jobId: string;
  status: "ACCEPTED" | "RUNNING" | "COMPLETED" | "FAILED";
  treasuryPermitId: string;
  createdAt: string;
  updatedAt: string;
  receipt?: unknown;
  artifact?: Record<string, unknown>;
  sha256Match?: boolean;
  edgeAudit?: Record<string, unknown> | null;
  failovers?: number;
  progressLog?: string[];
  error?: string;
}

const asyncDispatchStore = new Map<string, AsyncDispatchRecord>();

export async function GET(request: NextRequest) {
  try {
    const rateLimited = enforceApiRateLimit(
      request,
      "instabox_dispatch_get",
      AUTH_RATE_LIMITS.DISPATCH_PER_IP.max,
      AUTH_RATE_LIMITS.DISPATCH_PER_IP.windowMs,
    );
    if (rateLimited) return rateLimited;

    const ipBlocked = enforceControlPlaneIpAllowlist(request);
    if (ipBlocked) return ipBlocked;

    const registry = InstaBoxFleetRegistry.getInstance();

    const authHeader = request.headers.get("authorization") || "";
    const customHeader = request.headers.get("x-instabox-secret") || "";
    const token = (authHeader.replace(/^Bearer\s+/i, "") || customHeader).trim();

    // Strict control plane admin authentication to protect sensitive fleet metadata
    if (!token || !registry.authenticateControlPlaneAdmin(token)) {
      return NextResponse.json(
        {
          success: false,
          error: "Unauthorized: Control plane admin secret required to inspect fleet metadata.",
        },
        { status: 401 },
      );
    }

    const pollJobId = request.nextUrl.searchParams.get("jobId")?.trim();
    if (pollJobId) {
      const record = asyncDispatchStore.get(pollJobId);
      if (!record) {
        return NextResponse.json(
          { success: false, error: `Async dispatch job '${pollJobId}' not found.` },
          { status: 404 },
        );
      }
      return NextResponse.json({ success: true, ...record });
    }

    const gateway = ComputeGateway.getInstance();
    const pool = gateway.getPool();
    const snapshot = await pool.snapshot();

    const instaboxNodes = registry.getAllNodeIds().map((nodeId) => {
      const record = registry.getNodeRecord(nodeId);
      const health = registry.getNodeHealth(nodeId);
      const poolEntry = snapshot.find((s) => s.workerId === `instabox-${nodeId}`);

      return {
        nodeId,
        workerId: `instabox-${nodeId}`,
        health,
        isDraining: record?.isDraining ?? false,
        eligibleInPool: poolEntry?.eligible ?? false,
        metrics: record?.metrics,
        lastHeartbeatAt: record?.lastHeartbeatAt,
        executions: {
          total: record?.totalAttempts ?? 0,
          successful: record?.successfulExecutions ?? 0,
          failed: record?.failedExecutions ?? 0,
        },
      };
    });

    return NextResponse.json({
      status: "active",
      timestamp: new Date().toISOString(),
      nodes: instaboxNodes,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || "Failed to retrieve fleet status" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const rateLimited = enforceApiRateLimit(
      request,
      "instabox_dispatch",
      AUTH_RATE_LIMITS.DISPATCH_PER_IP.max,
      AUTH_RATE_LIMITS.DISPATCH_PER_IP.windowMs,
    );
    if (rateLimited) return rateLimited;

    const ipBlocked = enforceControlPlaneIpAllowlist(request);
    if (ipBlocked) return ipBlocked;

    const registry = InstaBoxFleetRegistry.getInstance();

    const authHeader = request.headers.get("authorization") || "";
    const customHeader = request.headers.get("x-instabox-secret") || "";
    const token = (authHeader.replace(/^Bearer\s+/i, "") || customHeader).trim();

    const body = await request.json().catch(() => ({}));
    const targetNodeId = body.targetNodeId as InstaBoxWorkerNodeId | undefined;

    // Strict control plane admin authentication
    const isAdminValid = registry.authenticateControlPlaneAdmin(token);
    if (!token || !isAdminValid) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Invalid control plane admin dispatch secret." },
        { status: 401 },
      );
    }

    if (targetNodeId && !isAllowedInstaBoxWorkerNode(targetNodeId)) {
      return NextResponse.json(
        { success: false, error: `Invalid or excluded target node: ${targetNodeId}` },
        { status: 400 },
      );
    }

    const breaker = ControlPlaneCircuitBreaker.getInstance();
    if (body.action !== "drain" && body.action !== "undrain") {
      const intake = breaker.allowIntake();
      if (!intake.allowed) {
        return NextResponse.json(
          {
            success: false,
            error: "Systemic circuit breaker OPEN: intake-paused",
            code: "INTAKE_PAUSED",
            breaker: intake.snapshot,
          },
          { status: 503 },
        );
      }
    }

    if (body.action === "drain" || body.action === "undrain") {
      if (!targetNodeId) {
        return NextResponse.json(
          { success: false, error: "targetNodeId required for drain/undrain action." },
          { status: 400 },
        );
      }
      const draining = body.action === "drain";
      registry.setNodeDraining(targetNodeId, draining);
      return NextResponse.json({
        success: true,
        action: body.action,
        nodeId: targetNodeId,
        isDraining: draining,
        health: registry.getNodeHealth(targetNodeId),
      });
    }

    const maxDurationSeconds = Math.max(30, Number(process.env.MAX_RENDER_DURATION_SECONDS || 180));
    const durationSeconds = Math.max(1, Math.min(maxDurationSeconds, Number(body.duration || 2)));
    const jobId = body.jobId || `instabox-job-${targetNodeId || "fleet"}-${Date.now().toString(36)}`;
    const topic = body.topic || "ShortForge FactoryOS Distributed Render";
    const attemptId = Math.max(1, Math.floor(Number(body.attemptId) || 1));
    const voiceId =
      body.voiceId === undefined || body.voiceId === null ? DEFAULT_VOICE_ID : body.voiceId;

    if (typeof voiceId !== "string" || !ALLOWED_VOICES.has(voiceId)) {
      return NextResponse.json(
        { success: false, error: `Unknown voiceId: ${String(voiceId)}` },
        { status: 400 },
      );
    }

    // Wake-on-dispatch: sleeping workers are woken keylessly (SSH gateway resume)
    // before failing with NO_PROVIDER. One cycle is shared by concurrent requests.
    const wakeCandidates = (targetNodeId ? [targetNodeId] : registry.getAllNodeIds()).filter(
      (id) => !registry.getNodeRecord(id)?.isDraining && registry.getNodeHealth(id).state !== "HEALTHY",
    );
    if (wakeCandidates.length > 0) {
      await ensureWorkerCapacity({
        nodeIds: wakeCandidates,
        hasCapacity: () =>
          targetNodeId
            ? registry.isNodeAvailable(targetNodeId)
            : registry.getAllNodeIds().some((id) => registry.isNodeAvailable(id)),
      });
    }

    const nodeIndex = targetNodeId ? parseInt(targetNodeId.replace(/\D/g, "") || "1", 10) : 1;
    const audioFreq = 220 + ((nodeIndex * 55) % 880);

    const localRenderIntent = body.localRenderIntent || {
      project_id: `proj_${jobId}`,
      title: topic,
      output: {
        width: 1080,
        height: 1920,
        fps: 30,
        duration_seconds: durationSeconds,
        video_codec: "libx264",
        audio_codec: "aac",
      },
      safe_area: { top: 160, bottom: 320, left: 60, right: 120 },
      scenes: [
        {
          scene_id: "scene_01",
          template_id: "facts.rapid-facts.v1",
          narration_text: topic,
          duration_seconds: durationSeconds,
          shots: [
            {
              id: "shot_01",
              recipe_id: "KINETIC_HOOK",
              start_seconds: 0.0,
              duration_seconds: durationSeconds,
              props: {
                headline: topic,
                subtext: `Verified on ${targetNodeId || "InstaBox Fleet"}`,
                background_type: nodeIndex % 2 === 0 ? "DEEP_INDIGO" : "AMBER_HISTORY",
              },
            },
          ],
          audio_tracks: [
            {
              track_id: `audio_tone_${nodeIndex}`,
              frequency: audioFreq,
              duration_seconds: durationSeconds,
              volume: 0.8,
              is_narration: true,
            },
          ],
        },
      ],
    };

    const computeJob: ComputeJob = {
      jobId,
      factoryExecutionId: `fx_${jobId}`,
      missionId: body.missionId || `mission_${jobId}`,
      workloadType: "RENDER",
      manifest: {
        topic,
        duration: durationSeconds,
        fps: 30,
        voiceId,
        localRenderIntent,
        targetNodeId,
        attemptId,
      },
      inputArtifacts: {
        bundleId: `bundle_${jobId}`,
        artifacts: [],
        createdTimestamp: Date.now(),
      },
      requirements: {
        workloadType: "RENDER",
        gpuRequired: false,
        minCpuCores: 2,
        minMemoryMb: 4000,
      },
      priority: "HIGH",
      timeoutMs: 300_000,
      createdAt: new Date().toISOString(),
    };

    const gateway = ComputeGateway.getInstance();
    const treasuryService = await getTreasuryRuntime();
    const accountId =
      typeof body.accountId === "string" && body.accountId.trim()
        ? body.accountId.trim()
        : "factory";

    try {
      const expiredCount = await treasuryService.expireDueReservations(accountId);
      if (expiredCount > 0) {
        console.warn(`[InstaBox Dispatch] Reconciled ${expiredCount} expired Treasury reservation(s) for account ${accountId}`);
      }
    } catch (reconcileErr: any) {
      console.error("[InstaBox Dispatch] Stale-reservation reconciliation failed:", reconcileErr);
    }

    const account = await treasuryService.getAccount(accountId);
    if (!account) {
      return NextResponse.json(
        {
          success: false,
          error: `Treasury account '${accountId}' is not provisioned or funded.`,
        },
        { status: 402 },
      );
    }

    const policyCommandId = `policy_instabox_${jobId}`;
    const scopeDigest = computeTreasuryExecutionScopeDigest({
      version: 1,
      missionId: computeJob.missionId || `mission_${jobId}`,
      jobId: computeJob.jobId,
      floorId: "floor06_rendering",
      overseerCommandId: policyCommandId,
      renderIntent: undefined,
    });

    const { reservation, permit } = await treasuryService.reserve({
      commandId: `treasury_instabox_${jobId}_${attemptId}`,
      overseerCommandId: policyCommandId,
      issuer: { authority: "DISPATCH_STANDING_POLICY", issuerId: policyCommandId },
      accountId,
      missionId: computeJob.missionId || `mission_${jobId}`,
      runId: policyCommandId,
      floorId: "floor06_rendering",
      taskId: computeJob.jobId,
      attemptId: `${computeJob.jobId}:${attemptId}`,
      purpose: "InstaBox F06 physical render execution",
      resourceRequest: [
        {
          kind: "COMPUTE",
          workloadType: "RENDER",
          requiresGpu: false,
          scarcityUnits: 60,
          verificationRequired: true,
        },
      ],
      budgetEnvelope: {
        maxCostUsd: 0.5,
        maxCapacityUnits: 60,
        maxDurationMs: computeJob.timeoutMs,
        // Free-tier fleet nodes suspend/fail independently; without failover the
        // first bad node fails the whole job. 2 retries = 3 distinct nodes max.
        maxRetries: 2,
      },
      priority: "HIGH",
      expiresAt: new Date(Date.now() + computeJob.timeoutMs).toISOString(),
      idempotencyKey: `instabox:${computeJob.missionId || `mission_${jobId}`}:${jobId}:${attemptId}`,
      scopeDigest,
    });

    gateway.bindTreasury(treasuryService, process.env.NODE_ENV === "production");
    const progressLog: string[] = [];
    const isAsync =
      body.async === true || request.nextUrl.searchParams.get("async") === "true";

    const executeAndSettle = async (): Promise<{ status: number; payload: Record<string, unknown> }> => {
      let dispatchResult: Awaited<ReturnType<typeof gateway.submitJob>>;
      try {
        dispatchResult = await gateway.submitJob(
          computeJob,
          (msg) => progressLog.push(`[${new Date().toISOString()}] ${msg}`),
          "INSTABOX",
          permit,
        );
      } catch (submitErr: any) {
        try {
          await treasuryService.release(reservation.reservationId, "INSTABOX_DISPATCH_FAILED");
        } catch (releaseErr) {
          console.error(
            `[InstaBox Dispatch] Treasury release failed for ${reservation.reservationId}:`,
            releaseErr,
          );
        }
        if (/No suitable compute provider/i.test(submitErr?.message || "")) {
          return {
            status: 503,
            payload: { success: false, code: "NO_PROVIDER", error: submitErr.message },
          };
        }
        throw submitErr;
      }

      const receipt = dispatchResult.receipt;
      if (receipt.status !== "COMPLETED") {
        try {
          await treasuryService.release(reservation.reservationId, "INSTABOX_EXECUTION_INCOMPLETE");
        } catch (releaseErr) {
          console.error(
            `[InstaBox Dispatch] Treasury release failed for ${reservation.reservationId}:`,
            releaseErr,
          );
        }
        breaker.recordFailure();
        return {
          status: 502,
          payload: {
            success: false,
            receipt,
            failovers: dispatchResult.failovers,
            progressLog,
            error: receipt.failureReason || "Render execution failed.",
          },
        };
      }

      const artifactRef = receipt.outputArtifacts[0];
      if (!artifactRef || !artifactRef.uri) {
        return {
          status: 500,
          payload: {
            success: false,
            receipt,
            progressLog,
            error: "Receipt COMPLETED but no physical outputArtifact was returned.",
          },
        };
      }

      const cas = ContentAddressedStore.getInstance();
      const localPhysicalPath = artifactRef.uri;

      const integrity = await cas.verifyArtifactIntegrity(artifactRef);
      const computedSha256 = integrity.actualSha256 || "";
      if (!integrity.valid) {
        return {
          status: integrity.actualSha256 ? 422 : 500,
          payload: {
            success: false,
            receipt,
            error:
              integrity.error ||
              `Physical CAS SHA-256 digest mismatch: expected ${artifactRef.sha256}, got ${computedSha256}`,
            computedSha256,
            expectedSha256: artifactRef.sha256,
          },
        };
      }

      const edgeAudit = ((receipt as any).edgeAudit || null) as Record<string, any> | null;
      try {
        const consumption = computeInstaBoxRenderSettlement(receipt, reservation.reservationId);
        await treasuryService.settle(reservation.reservationId, consumption);
      } catch (settleErr) {
        console.error(
          `[InstaBox Dispatch] Treasury settle failed for ${reservation.reservationId}:`,
          settleErr,
        );
        throw settleErr;
      }
      breaker.recordSuccess();

      return {
        status: 200,
        payload: {
          success: true,
          jobId,
          treasuryPermitId: permit.permitId,
          receipt,
          artifact: {
            ...artifactRef,
            localPhysicalPath,
            // S3/B2 artifacts are not on this disk; hand back a short-lived read URL.
            ...(localPhysicalPath.startsWith("s3://")
              ? {
                  presignedGetUrl: cas.getPresignedUrl(
                    "GET",
                    S3CasDriver.keyFromUri(localPhysicalPath),
                    900,
                  ),
                }
              : {}),
            computedSha256,
            sha256Match: true,
          },
          sha256Match: true,
          edgeAudit,
          failovers: dispatchResult.failovers,
          progressLog,
        },
      };
    };

    if (isAsync) {
      const nowIso = new Date().toISOString();
      asyncDispatchStore.set(jobId, {
        jobId,
        status: "ACCEPTED",
        treasuryPermitId: permit.permitId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      void (async () => {
        try {
          const current = asyncDispatchStore.get(jobId);
          if (current) {
            asyncDispatchStore.set(jobId, {
              ...current,
              status: "RUNNING",
              updatedAt: new Date().toISOString(),
            });
          }
          const outcome = await executeAndSettle();
          const prev = asyncDispatchStore.get(jobId);
          asyncDispatchStore.set(jobId, {
            jobId,
            status: outcome.status === 200 ? "COMPLETED" : "FAILED",
            treasuryPermitId: permit.permitId,
            createdAt: prev?.createdAt || nowIso,
            updatedAt: new Date().toISOString(),
            receipt: outcome.payload.receipt,
            artifact: outcome.payload.artifact as Record<string, unknown> | undefined,
            sha256Match: Boolean(outcome.payload.sha256Match),
            edgeAudit: outcome.payload.edgeAudit as Record<string, unknown> | null | undefined,
            failovers: outcome.payload.failovers as number | undefined,
            progressLog,
            error: outcome.payload.error as string | undefined,
          });
        } catch (bgErr: any) {
          const prev = asyncDispatchStore.get(jobId);
          asyncDispatchStore.set(jobId, {
            jobId,
            status: "FAILED",
            treasuryPermitId: permit.permitId,
            createdAt: prev?.createdAt || nowIso,
            updatedAt: new Date().toISOString(),
            progressLog,
            error: bgErr?.message || "Async dispatch failed",
          });
        }
      })();

      return NextResponse.json(
        {
          success: true,
          async: true,
          jobId,
          status: "ACCEPTED",
          treasuryPermitId: permit.permitId,
          pollUrl: `/api/rendering/instabox/dispatch?jobId=${encodeURIComponent(jobId)}`,
        },
        { status: 202 },
      );
    }

    const syncOutcome = await executeAndSettle();
    return NextResponse.json(syncOutcome.payload, { status: syncOutcome.status });
  } catch (err: any) {
    if (/No suitable compute provider/i.test(err?.message || "")) {
      return NextResponse.json(
        { success: false, code: "NO_PROVIDER", error: err.message },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { success: false, error: err.message || "Internal server error during dispatch" },
      { status: 500 },
    );
  }
}
