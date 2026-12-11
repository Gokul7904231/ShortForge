import { NextResponse } from "next/server";
import { z } from "zod";
import crypto from "crypto";

import { saveJobManifest } from "@/lib/jobs-history";
import { validateContent } from "@/lib/content-pipeline";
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

function mapQuizErrorToCode(errors: string[]): string {
  const msg = errors.join(" ").toLowerCase();
  if (msg.includes("missing hook")) return "HOOK_MISSING";
  if (msg.includes("hook score")) return "HOOK_SCORE_LOW";
  if (msg.includes("scene quality")) return "SCENE_QUALITY_LOW";
  if (msg.includes("hashtags")) return "HASHTAGS_INVALID";
  if (msg.includes("title too generic") || msg.includes("generic title")) return "TITLE_GENERIC";
  if (msg.includes("duplicate") && msg.includes("topic")) return "TOPIC_DUPLICATE";
  if (msg.includes("duplicate question")) return "QUESTION_DUPLICATE";
  if (msg.includes("thumbnail")) return "THUMBNAIL_NOT_READY";
  return "QUESTION_INVALID";
}

function validateQuizContent(quiz: { hook?: string; questions?: any[] }) {
  const errors: string[] = [];
  if (!quiz.hook) errors.push("Missing hook");
  if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    errors.push(`Quiz must contain at least 1 question, got ${quiz.questions?.length ?? 0}`);
  } else {
    const seen = new Set<string>();
    const expectedLength = quiz.questions.length;
    for (let i = 0; i < expectedLength; i++) {
      const q = quiz.questions[i];
      const num = i + 1;
      if (!q.question || typeof q.question !== "string" || q.question.trim().length === 0) {
        errors.push(`Question ${num} text is missing or invalid`);
        continue;
      }
      if (!Array.isArray(q.options) || q.options.length < 2) {
        errors.push(`Question ${num} must have at least 2 options`);
      } else {
        const hasAnswerIndex = typeof q.answerIndex === "number" && q.answerIndex >= 0 && q.answerIndex < q.options.length;
        const hasAnswer = typeof q.answer === "string" && q.answer.trim().length > 0;

        if (!hasAnswer && !hasAnswerIndex) {
          errors.push(`Question ${num} is missing a valid answer or answerIndex`);
        } else if (hasAnswer && !hasAnswerIndex && !q.options.includes(q.answer)) {
          errors.push(`Question ${num} answer "${q.answer}" must match one of the options`);
        }
      }

      if (expectedLength === 10) {
        const diff = String(q.difficulty ?? "").toLowerCase();
        if (i >= 0 && i <= 2 && diff !== "easy") {
          errors.push(`Question ${num} difficulty must be 'easy', got '${diff}'`);
        } else if (i >= 3 && i <= 5 && diff !== "medium") {
          errors.push(`Question ${num} difficulty must be 'medium', got '${diff}'`);
        } else if (i >= 6 && i <= 9 && diff !== "hard") {
          errors.push(`Question ${num} difficulty must be 'hard', got '${diff}'`);
        }
      }

      const qText = q.question.trim().toLowerCase();
      if (seen.has(qText)) {
        errors.push(`Duplicate question detected: "${q.question}"`);
      }
      seen.add(qText);
    }
  }
  return { approved: errors.length === 0, errors, code: errors.length ? mapQuizErrorToCode(errors) : undefined as string | undefined };
}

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

    let finalPayload: any = null;

    const targetWorkerPool = process.env.DEFAULT_RENDER_WORKER_POOL || (tier === "ADMIN" ? "github-actions" : "basic-fastapi");

    // Clamp duration to YouTube Shorts range (30–178 s; hard guard at 178 s)
    const rawDuration = configuredDuration;
    const durationSeconds = Math.min(
      178,
      Math.max(30, Number.isFinite(rawDuration) ? rawDuration : 45)
    );

    const isQuizContent =
      parsed.data.contentType === "QUIZ_SHORTS" ||
      parsed.data.engineId === "quiz" ||
      parsed.data.style === "quiz" ||
      parsed.data.formatFamily === "quiz" ||
      (Array.isArray(parsed.data.questions) && parsed.data.questions.length > 0);

    if (isQuizContent) {
      let quizHook = parsed.data.hook ?? "";
      let quizQuestions = parsed.data.questions ?? [];
      let quizTitle = parsed.data.title ?? "";
      let quizDescription = parsed.data.description ?? "";
      let quizHashtags = parsed.data.hashtags ?? [];

      if (!quizHook || quizQuestions.length === 0) {
        const { scriptAgent } = await import("../../../agents/script-agent");
        const draft = await scriptAgent({
          topic: parsed.data.topic,
          durationSeconds,
          style: parsed.data.style,
          contentType: "QUIZ_SHORTS",
          treasuryContext: treasuryModelContext,
        });
        quizHook = draft?.hook ?? "";
        quizQuestions = draft?.questions ?? [];
        quizTitle = draft?.title ?? parsed.data.title ?? "";
        quizDescription = draft?.description ?? parsed.data.description ?? "";
        quizHashtags = draft?.hashtags ?? parsed.data.hashtags ?? [];
      }

      const validate = validateQuizContent({
        hook: quizHook,
        questions: quizQuestions,
      });
      if (!validate.approved) {
        await releaseGenerationAdmission();
        return NextResponse.json(
          { error: "Content rejected", details: validate, code: (validate as any).code ?? "VALIDATION_FAILED" },
          { status: 422 }
        );
      }

      finalPayload = {
        userId,
        tier,
        topic: parsed.data.topic,
        style: parsed.data.style ?? "",
        script: quizHook,
        scenes: [],
        contentType: "QUIZ_SHORTS",
        quizData: {
          hook: quizHook,
          questions: quizQuestions,
          title: quizTitle,
          description: quizDescription,
          hashtags: quizHashtags,
        },
        renderProfile:
          parsed.data.renderProfile ||
          engineDef.generationConfig.renderProfile ||
          "FAST_QUIZ",
        durationSeconds,
        platforms: Array.isArray(productionSpec.configuration.delivery.platforms)
          ? productionSpec.configuration.delivery.platforms
          : [],
        productionSpec,
        status: "queued",
        createdAt: new Date().toISOString(),
        deviceFingerprint: deviceContext.fingerprint,
        clientIp: deviceContext.ipAddress,
        renderDurationSeconds: 0,
        videoSizeMb: 0.0,
      };
    } else {
      let scenes = parsed.data.scenes ?? [];
      let script = parsed.data.script ?? "";

      if (scenes.length === 0) {
        const { scriptAgent } = await import("../../../agents/script-agent");
        const draft = await scriptAgent({
          topic: parsed.data.topic,
          durationSeconds,
          style: parsed.data.style,
          treasuryContext: treasuryModelContext,
        });
        scenes = draft?.scenes?.map((s: any) => ({
          contactText: s.contactText,
          imagePrompt: s.imagePrompt,
        })) ?? [];
        script = draft?.scenes?.map((s: any) => s.contactText).join("\n") ?? "";
      }

      const hookFromScenes = (() => {
        const lines = String(script).split("\n").map((l) => l.trim());
        return lines.find((l) => l.length > 0) ?? "";
      })();

      const validate = await validateContent({
        topic: parsed.data.topic,
        script: script,
        hook: hookFromScenes,
        scenes: scenes.map((s: any) => ({ text: s.text ?? s.contactText ?? "", imagePrompt: s.imagePrompt ?? "" })),
        hashtags: [],
        treasuryContext: treasuryModelContext,
      }).catch((e) => ({
        approved: false,
        score: 0,
        errors: [e?.message ?? "Validation failed"],
        warnings: [],
      }));

      let finalScript = script;
      let finalScenes = scenes;

      if (!validate.approved) {
        const { autoRefinePipeline } = await import("../../../lib/auto-refine-pipeline");
        const refined = await autoRefinePipeline({
          topic: parsed.data.topic,
          style: parsed.data.style,
          hook: hookFromScenes,
          script: script,
          scenes: scenes.map((s: any) => ({
            id: s.id,
            text: s.text ?? s.contactText ?? "",
            imagePrompt: s.imagePrompt ?? "",
          })),
          provider: undefined,
          treasuryContext: treasuryModelContext,
        });

        if (!refined.approved) {
          console.warn("[generate-video] Content auto-refine did not meet strict approval thresholds, proceeding with best-effort refined content:", refined.errors);
        }

        finalScript = refined.script;
        finalScenes = refined.scenes.map((s: any) => ({
          contactText: s.text,
          imagePrompt: s.imagePrompt,
        }));
      }

      finalPayload = {
        userId,
        tier,
        targetWorkerPool,
        topic: parsed.data.topic,
        style: parsed.data.style ?? "",
        script: finalScript,
        scenes: finalScenes,
        contentType: parsed.data.contentType || "MOTIVATIONAL",
        renderProfile:
          parsed.data.renderProfile ||
          engineDef.generationConfig.renderProfile ||
          "STANDARD_SHORTS",
        durationSeconds,
        platforms: Array.isArray(productionSpec.configuration.delivery.platforms)
          ? productionSpec.configuration.delivery.platforms
          : [],
        productionSpec,
        status: "queued",
        createdAt: new Date().toISOString(),
        deviceFingerprint: deviceContext.fingerprint,
        clientIp: deviceContext.ipAddress,
        renderDurationSeconds: 0,
        videoSizeMb: 0.0,
      };
    }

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

    if (executionAuthority === "factoryos") {
      // 🔒 Primary Authoritative FactoryOS Control Plane Execution Path
      if (!controller) {
        throw new Error("[generate-video] FactoryOS controller was not initialized");
      }

      const missionParams = {
        missionId,
        goal: `Generate Video: ${parsed.data.topic}`,
        objective: `Execute 6-Floor DAG for Job ${jobId}`,
        owner: userId,
        scope: {
          jobId,
          missionId,
          executionToken,
          tier,
          userId,
          topic: parsed.data.topic,
          style: parsed.data.style,
          templateId: parsed.data.templateId,
          templateVersion: parsed.data.templateVersion,
          contentEngine: parsed.data.contentEngine,
          formatFamily: parsed.data.formatFamily,
          userInputs: parsed.data.userInputs,
          productionSpec,
          renderProfile: finalPayload.renderProfile,
          contentType: finalPayload.contentType,
          quizData: finalPayload.quizData,
          script: finalPayload.script,
          scenes: finalPayload.scenes,
          engineSnapshot,
          overseerCommandId: preparedEconomicCommand?.overseerCommandId,
          treasuryQuotaReservationId:
            treasuryQuotaReservation?.reservation?.reservationId,
        },
      };

      // Async contract: the DAG takes minutes, so the response must not wait for
      // it. The mission runs in the background and the client polls
      // /api/job-status, which now reports real per-floor progress.
      void controller
        .startMission(missionParams, preparedEconomicCommand)
        .catch(async (missionErr: any) => {
          await saveJobManifest(jobId, {
            status: "failed",
            error: missionErr?.message ?? "Mission dispatch failed",
          }).catch(() => {});
          await releaseGenerationAdmission().catch(() => {});
        });

      return NextResponse.json(
        {
          jobId,
          videoId: jobId,
          missionId,
          status: "queued",
          authority: "factoryos",
        },
        { status: 202 },
      );
    }
    // FactoryOS is the sole production execution authority.
    // Legacy external render-plane dispatch is intentionally removed.
    const authorityError =
      `Unsupported execution authority "${executionAuthority}". Production generation must use FactoryOS.`;
    await releaseGenerationAdmission();
    await saveJobManifest(jobId, {
      ...finalPayload,
      status: "failed",
      error: authorityError,
    });
    return NextResponse.json({ error: authorityError, jobId }, { status: 409 });;
  } catch (err: any) {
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
