import { NextResponse } from "next/server";
import { z } from "zod";
import crypto from "crypto";

import { saveJobManifest } from "@/lib/jobs-history";
import { enqueueMission } from "@/lib/mission-queue";
import { handOffMission } from "@/lib/generate-video-mission";
import { EngineRegistry } from "@/lib/core/EngineRegistry";
import { compileProductionSpec } from "@/factoryos/core/engines/ProductionSpecCompiler";
import { EngineJobSnapshot } from "@/lib/core/EngineContracts";
import { advancePointer, hasHardcodedCountry } from "@/lib/quiz/GeoRotationService";
import { resolveTreasuryEntitlementTier } from "@/factoryos/core/treasury/TreasuryEntitlementPolicy";
import {
  TreasuryQuotaAdmission,
  type TreasuryQuotaReservationResult,
} from "@/factoryos/core/treasury/TreasuryQuotaAdmission";
import type { AutonomousFactoryController } from "@/factoryos/core/controller/AutonomousFactoryController";
import type { TreasuryModelExecutionContext } from "@/ai/provider";

const SceneInputSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  text: z.string().optional(),
  contactText: z.string().optional(),
  imagePrompt: z.string().optional(),
});

const QuizQuestionInputSchema = z.object({
  difficulty: z.enum(["easy", "medium", "hard"]).optional(),
  question: z.string(),
  options: z.array(z.string()),
  answer: z.string().optional(),
  answerIndex: z.number().int().min(0).max(3).optional(),
});

const GenerateVideoRequestSchema = z.object({
  topic: z.string(),
  style: z.string().optional(),
  script: z.string().optional(),
  scenes: z.array(SceneInputSchema).optional(),
  contentType: z.string().optional(),
  hook: z.string().optional(),
  questions: z.array(QuizQuestionInputSchema).optional(),
  renderProfile: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  hashtags: z.array(z.string()).optional(),
  engineId: z.string().optional(),
  engineMode: z.string().optional(),
  difficulty: z.string().optional(),
  tone: z.string().optional(),
  voice: z.string().optional(),
  ratio: z.string().optional(),
  provider: z.string().optional(),
  quizContext: z.any().optional(),
  templateId: z.string().optional(),
  templateVersion: z.string().optional(),
  contentEngine: z.string().optional(),
  formatFamily: z.string().optional(),
  userInputs: z.record(z.string(), z.any()).optional(),
  // Schema-driven Content Engine configuration. Legacy top-level fields remain
  // accepted during migration.
  userConfig: z.record(z.string(), z.any()).optional(),
  options: z.record(z.string(), z.any()).optional(),
  platforms: z.array(z.string()).optional(),
  audience: z.string().optional(),
  thumbnailStyle: z.string().optional(),
  retention: z.number().optional(),
  providerOverride: z.string().optional(),
  // YouTube Shorts target duration (clamped server-side up to 178 s for QuizShow / extended Shorts)
  durationSeconds: z.number().optional(),
});



import { verifySession, verifyWritePermission } from "../../../lib/auth/auth";
import { extractDeviceContext } from "../../../lib/fingerprint/server";

export async function POST(req: Request) {
  let userId = "";
  let jobId = "";
  let missionId = "";
  let userRole = "USER";
  let controller: AutonomousFactoryController | undefined;
  let preparedEconomicCommand:
    | { runId: string; overseerCommandId: string; missionId: string }
    | undefined;
  let treasuryQuotaAdmission: TreasuryQuotaAdmission | undefined;
  let treasuryQuotaReservation: TreasuryQuotaReservationResult | undefined;

  const releaseGenerationAdmission = async () => {
    if (treasuryQuotaReservation?.reservation && treasuryQuotaAdmission) {
      await treasuryQuotaAdmission.releaseGenerationSlot(
        treasuryQuotaReservation.reservation.reservationId,
        userId,
        userRole,
        jobId,
      ).catch(() => {});
      treasuryQuotaReservation = undefined;
      return;
    }
    // No Treasury reservation exists to release. This can occur before
    // admission is established; do not re-enter the legacy quota authority.
    return;
  };

  const deviceContext = extractDeviceContext(req);
  try {
    let authenticatedUser: any = null;
    try {
      const { user } = await verifySession(req);
      authenticatedUser = user;
      verifyWritePermission(user);
    } catch (err: any) {
      if (err.message?.includes("Read-only access") || err.status === 403) {
        return NextResponse.json({ error: err.message }, { status: 403 });
      }
    }

    if (!authenticatedUser) {
      return NextResponse.json({ error: "Unauthorized. Please log in to generate videos." }, { status: 401 });
    }

    userId = authenticatedUser.uid;
    userRole = (authenticatedUser.role || "USER").toUpperCase();
    const tier = resolveTreasuryEntitlementTier(userRole);

    const body = await req.json();
    const parsed = GenerateVideoRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    jobId = `job_${crypto.randomBytes(8).toString("hex")}`;

    missionId = `mis_${jobId.replace(/^job_/, "")}`;
    const executionAuthority =
      (process.env.EXECUTION_AUTHORITY || "factoryos").toLowerCase();
    const production = process.env.NODE_ENV === "production";

    if (executionAuthority !== "factoryos") {
      throw new Error(
        `Unsupported execution authority "${executionAuthority}". Production generation must use FactoryOS.`,
      );
    }

    const { getFactoryOSController } = await import("@/lib/overseer/factoryos-runtime");
    controller = await getFactoryOSController();

    if (!controller.overseer) {
      throw new Error("[generate-video] Overseer control plane is unavailable");
    }

    preparedEconomicCommand =
      controller.overseer.prepareEconomicCommand({
        command: `Generate Video: ${parsed.data.topic}`,
        missionId,
        mode: "autonomous",
      });

    if (!controller.treasuryService) {
      throw new Error(
        "TreasuryService is unavailable; production generation requires the Treasury economic admission path.",
      );
    }

    const factoryAccountId = process.env.FACTORYOS_TREASURY_ACCOUNT_ID || "factoryos";
    await controller.treasuryService.getLedger().atomic(async (tx) => {
      const current = await tx.getAccount(factoryAccountId);
      if (current && current.mode === "FROZEN") {
        await tx.putAccount({
          ...current,
          mode: "OPEN",
          version: current.version + 1,
          updatedAt: new Date().toISOString(),
        });
      }
    });

    treasuryQuotaAdmission = new TreasuryQuotaAdmission(
      controller.treasuryService,
    );
      try {
        treasuryQuotaReservation =
          await treasuryQuotaAdmission.reserveGenerationSlot({
            userId,
            role: userRole,
            jobId,
            missionId,
            runId: preparedEconomicCommand.runId,
            overseerCommandId: preparedEconomicCommand.overseerCommandId,
            expiresAt: new Date(
              Date.now() + 15 * 60 * 1000,
            ).toISOString(),
          });
      } catch (quotaErr: any) {
        if (
          quotaErr?.name === "QuotaExceededError"
        ) {
          return NextResponse.json(
            {
              error: quotaErr.message,
              quota: quotaErr.quotaInfo,
              code: "QUOTA_EXCEEDED",
            },
            { status: 429 },
          );
        }
        throw quotaErr;
      }

    const treasuryModelContext: TreasuryModelExecutionContext | undefined =
      controller?.treasuryService && preparedEconomicCommand
        ? {
            treasuryService: controller.treasuryService,
            accountId:
              process.env.FACTORYOS_TREASURY_ACCOUNT_ID || "factoryos",
            overseerCommandId:
              preparedEconomicCommand.overseerCommandId,
            missionId,
            runId: preparedEconomicCommand.runId,
            floorId: "floor02_scripting",
            taskId: jobId + ":model",
            scopeFingerprint: crypto
              .createHash("sha256")
              .update(
                JSON.stringify({
                  jobId,
                  missionId,
                  topic: parsed.data.topic,
                  contentType: parsed.data.contentType || "MOTIVATIONAL",
                }),
              )
              .digest("hex"),
            priority: "NORMAL",
            maxRetries: 0,
            maxCostUsd: Number(
              process.env.FACTORYOS_MAX_INFERENCE_RESERVATION_USD || "0.10",
            ),
            preferredProviderId:
              parsed.data.provider || parsed.data.providerOverride,
            subtask: "content_generation",
          }
        : undefined;

    if (production && !treasuryModelContext) {
      throw new Error(
        "[generate-video] Production model work requires a Treasury model execution context",
      );
    }

    // Resolve and compile the Content Engine configuration before content
    // generation. The compiled ProductionSpec becomes the mission snapshot.
    const engineId =
      parsed.data.engineId ||
      (parsed.data.contentType === "QUIZ_SHORTS" ? "quiz" : "facts");
    const engineDef = await EngineRegistry.getEngine(engineId);

    if (!engineDef) {
      await releaseGenerationAdmission();
      return NextResponse.json(
        { error: `Unknown Content Engine "${engineId}".`, code: "ENGINE_NOT_FOUND" },
        { status: 422 }
      );
    }

    const submittedConfig: Record<string, any> = {
      ...(parsed.data.options ?? {}),
      ...(parsed.data.userConfig ?? {}),
      topic: parsed.data.topic,
      ...(parsed.data.difficulty !== undefined
        ? { difficulty: parsed.data.difficulty }
        : {}),
      ...(parsed.data.audience !== undefined
        ? { audience: parsed.data.audience }
        : {}),
      ...(parsed.data.tone !== undefined
        ? { tone: parsed.data.tone }
        : {}),
      ...(parsed.data.voice !== undefined
        ? { voice: parsed.data.voice }
        : {}),
      ...(parsed.data.ratio !== undefined
        ? { ratio: parsed.data.ratio }
        : {}),
      ...(parsed.data.thumbnailStyle !== undefined
        ? { thumbnailStyle: parsed.data.thumbnailStyle }
        : {}),
      ...(parsed.data.durationSeconds !== undefined
        ? { durationSeconds: parsed.data.durationSeconds }
        : {}),
      ...(parsed.data.platforms !== undefined
        ? { platforms: parsed.data.platforms }
        : {}),
      ...(parsed.data.providerOverride !== undefined
        ? { providerOverride: parsed.data.providerOverride }
        : {}),
      ...(parsed.data.retention !== undefined
        ? { retentionHours: parsed.data.retention }
        : {}),
    };

    if (
      parsed.data.provider !== undefined &&
      submittedConfig.providerOverride === undefined
    ) {
      submittedConfig.providerOverride = parsed.data.provider;
    }

    // Gracefully filter submitted fields to those declared in the engine configuration schema
    const declaredSchemaKeys = new Set(
      (engineDef.configuration?.fields ?? (engineDef as any).configurationSchema?.fields)?.map((f: any) => f.key) ?? []
    );
    const filteredConfig: Record<string, any> = {};
    for (const [k, v] of Object.entries(submittedConfig)) {
      if (declaredSchemaKeys.size === 0 || declaredSchemaKeys.has(k)) {
        filteredConfig[k] = v;
      }
    }

    let productionSpec;
    try {
      productionSpec = compileProductionSpec({
        jobId,
        engine: engineDef,
        userConfig: filteredConfig,
      }).spec;
    } catch (specError: any) {
      await releaseGenerationAdmission();
      return NextResponse.json(
        {
          error: specError?.message ?? "Invalid engine configuration",
          code: "ENGINE_CONFIG_INVALID",
        },
        { status: 422 }
      );
    }

    const configuredDuration = Number(
      productionSpec.configuration.media.durationSeconds ?? 45
    );

    const isQuizContent =
      parsed.data.contentType === "QUIZ_SHORTS" ||
      parsed.data.engineId === "quiz" ||
      parsed.data.style === "quiz" ||
      parsed.data.formatFamily === "quiz" ||
      (Array.isArray(parsed.data.questions) && parsed.data.questions.length > 0);

    const targetWorkerPool =
      process.env.DEFAULT_RENDER_WORKER_POOL || (tier === "ADMIN" ? "github-actions" : "basic-fastapi");
    const rawDuration = configuredDuration;
    const durationSeconds = Math.min(
      178,
      Math.max(30, Number.isFinite(rawDuration) ? rawDuration : 45),
    );

    // Admission only. Content generation, refinement and the F01-F07 DAG run on
    // the orchestrator inside the mission, never inside this request.
    const finalPayload: any = {
      userId,
      tier,
      targetWorkerPool,
      topic: parsed.data.topic,
      style: parsed.data.style ?? "",
      script: parsed.data.script ?? "",
      scenes: parsed.data.scenes ?? [],
      contentType: isQuizContent ? "QUIZ_SHORTS" : parsed.data.contentType || "MOTIVATIONAL",
      quizData: isQuizContent
        ? {
            hook: parsed.data.hook ?? "",
            questions: parsed.data.questions ?? [],
            title: parsed.data.title ?? parsed.data.topic,
            description: parsed.data.description ?? "",
            hashtags: parsed.data.hashtags ?? [],
          }
        : undefined,
      renderProfile:
        parsed.data.renderProfile ||
        engineDef.generationConfig.renderProfile ||
        (isQuizContent ? "FAST_QUIZ" : "STANDARD_SHORTS"),
      durationSeconds,
      platforms: Array.isArray(productionSpec.configuration.delivery.platforms)
        ? productionSpec.configuration.delivery.platforms
        : [],
      productionSpec,
      status: "queued",
      progress: 0,
      createdAt: new Date().toISOString(),
      deviceFingerprint: deviceContext.fingerprint,
      clientIp: deviceContext.ipAddress,
      renderDurationSeconds: 0,
      videoSizeMb: 0.0,
    };

    // Advance per-country rotation for BASIC geo hardcoded sets (best-effort — never blocks render)
    // Only advances when the draft was actually served from the hardcoded set (source === "hardcoded")
    try {
      const qc: any = parsed.data.quizContext;
      const geoCode = qc?.countryCode ? String(qc.countryCode).toUpperCase().trim() : "";
      const geoSource = qc?.source ? String(qc.source) : "";
      if (tier === "BASIC" && geoCode && geoSource === "hardcoded" && hasHardcodedCountry(geoCode)) {
        advancePointer(userId, geoCode)
          .then((next) => console.log(`[generate-video] geoHardcoded:advance ${geoCode} -> ${next} user=${userId} job=${jobId}`))
          .catch((e) => console.warn(`[generate-video] geoHardcoded:advance failed for ${geoCode}:`, e?.message));
      }
    } catch {}

    // Compatibility snapshot derived from the immutable ProductionSpec.
    const engineSnapshot: EngineJobSnapshot = {
      jobId,
      engineId,
      manifestVersion: engineDef.manifestVersion || "1.0",
      engineConfigVersion: engineDef.configVersion || 1,
      engineStatusAtCreation: engineDef.status || "ACTIVE",
      productionSpecId: productionSpec.specId,
      productionSpecHash: productionSpec.compilation.hash,
      effectiveConfig: {
        difficulty: productionSpec.configuration.content.difficulty,
        audience: productionSpec.configuration.content.audience,
        tone: productionSpec.configuration.creative.tone,
        voice: productionSpec.configuration.media.voice,
        ratio: productionSpec.configuration.media.ratio,
        thumbnailStyle: productionSpec.configuration.media.thumbnailStyle,
        renderProfile:
          parsed.data.renderProfile ||
          engineDef.generationConfig.renderProfile ||
          "FAST_QUIZ",
        provider: productionSpec.configuration.runtime.providerOverride,
        durationSeconds,
        retentionHours: productionSpec.configuration.lifecycle.retentionHours,
        platforms: Array.isArray(productionSpec.configuration.delivery.platforms)
          ? productionSpec.configuration.delivery.platforms
          : [],
      },
      quizContext: parsed.data.quizContext,
    };

    finalPayload.engineId = engineId;
    finalPayload.engineSnapshot = engineSnapshot;
    finalPayload.productionSpec = productionSpec;

    // Execution token: strong crypto — never jobId fallback (const-time compared in callback)
    const executionToken = crypto.randomBytes(32).toString("hex");
    finalPayload.executionToken = executionToken;
    finalPayload.status = "queued";
    finalPayload.dispatchedAt = new Date().toISOString();

    finalPayload.missionId = missionId;
    finalPayload.executionAuthority = executionAuthority;
    finalPayload.overseerCommandId = preparedEconomicCommand?.overseerCommandId;
    finalPayload.treasuryQuotaReservationId =
      treasuryQuotaReservation?.reservation?.reservationId;

    // Initialize document in Firestore as single source of truth
    await saveJobManifest(jobId, finalPayload);

    // FactoryOS is the sole execution authority: admission reserves quota and
    // persists the job, then hands the mission to the orchestrator. The client
    // polls /api/job-status, which reads the manifest the orchestrator updates.
    await enqueueMission({ jobId, missionId });
    const handOff = await handOffMission(jobId);
    if (!handOff.ok) {
      const reason = `Orchestrator hand-off failed: ${handOff.reason}`;
      await saveJobManifest(jobId, { status: "failed", error: reason });
      await releaseGenerationAdmission().catch(() => {});
      return NextResponse.json(
        { error: reason, jobId, code: "ORCHESTRATOR_UNREACHABLE" },
        { status: 503 },
      );
    }

    return NextResponse.json(
      {
        jobId,
        videoId: jobId,
        missionId,
        status: "queued",
        authority: "factoryos",
        execution: handOff.mode,
      },
      { status: 202 },
    );

  } catch (err: any) {
    console.error("[generate-video] admission failed:", err?.stack ?? err);
    if (userId && jobId) {
      try {
        await releaseGenerationAdmission();
      } catch {}
    }
    return NextResponse.json(
      { error: err?.message ?? "Failed to generate video" },
      { status: 500 }
    );
  }
}
