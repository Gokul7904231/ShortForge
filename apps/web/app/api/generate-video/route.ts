import { NextResponse } from "next/server";
import { z } from "zod";
import crypto from "crypto";

import { saveJobManifest } from "@/lib/jobs-history";
import { admitMission } from "@/lib/mission-queue";
import { handOffMission } from "@/lib/generate-video-mission";
import { EngineRegistry } from "@/lib/core/EngineRegistry";
import { compileProductionSpec } from "@/factoryos/core/engines/ProductionSpecCompiler";
import { EngineJobSnapshot } from "@/lib/core/EngineContracts";
import { advancePointer, hasHardcodedCountry } from "@/lib/quiz/GeoRotationService";
import { resolveTreasuryEntitlementTier } from "@/factoryos/core/treasury/TreasuryEntitlementPolicy";
import { getUserQuota } from "@/lib/quota/quota-service";
import { checkFloorHealthPreflight } from "@/factoryos/core/bridge/FloorHealthPreflight";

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
import { UserRepository } from "../../../lib/auth/user-repository";
import { extractDeviceContext } from "../../../lib/fingerprint/server";
import { db } from "../../../lib/firebase-admin";

/** Constant-time secret comparison (hashes first so lengths always match). */
function constantTimeSecretEqual(provided: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Fail-closed authentication for internal SCHEDULER dispatches. */
function authenticateSchedulerCall(req: Request): { ok: true; userId: string } | { ok: false; status: number; error: string } {
  const provided = (req.headers.get("x-internal-api-secret") || "").trim();
  const expectedKeys = [process.env.INTERNAL_API_SECRET_KEY, process.env.CRON_SECRET].filter(
    (k): k is string => typeof k === "string" && k.length > 0,
  );
  if (expectedKeys.length === 0) {
    return { ok: false, status: 500, error: "Internal scheduler auth misconfigured." };
  }
  if (!provided || !expectedKeys.some((expected) => constantTimeSecretEqual(provided, expected))) {
    return { ok: false, status: 401, error: "Unauthorized internal scheduler call." };
  }
  const schedulerUserId = (req.headers.get("x-scheduler-user-id") || "").trim();
  if (!schedulerUserId) {
    return { ok: false, status: 400, error: "Missing x-scheduler-user-id header." };
  }
  return { ok: true, userId: schedulerUserId };
}

const RATE_WINDOW_MS = 60_000;
const HOUR_WINDOW_MS = 3_600_000;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const userMinuteTimestamps = new Map<string, number[]>();
const userHourTimestamps = new Map<string, number[]>();
const localIdempotencyCache = new Map<string, { jobId: string; missionId: string; status: string; expiresAt: number }>();

function checkSlidingWindowRateLimit(userId: string, role: string): { allowed: boolean; retryAfterSec?: number; reason?: string } {
  const now = Date.now();
  const upperRole = role.toUpperCase();
  const isAdmin = upperRole === "ADMIN" || upperRole === "OWNER";
  const maxPerMin = isAdmin ? 60 : 10;

  const minList = (userMinuteTimestamps.get(userId) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (minList.length >= maxPerMin) {
    const oldest = minList[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    userMinuteTimestamps.set(userId, minList);
    return { allowed: false, retryAfterSec, reason: `Rate limit exceeded (${maxPerMin} req/min).` };
  }

  if (isAdmin) {
    const hourList = (userHourTimestamps.get(userId) || []).filter((ts) => now - ts < HOUR_WINDOW_MS);
    if (hourList.length >= 50) {
      const oldest = hourList[0];
      const retryAfterSec = Math.max(1, Math.ceil((HOUR_WINDOW_MS - (now - oldest)) / 1000));
      userHourTimestamps.set(userId, hourList);
      return { allowed: false, retryAfterSec, reason: "Safety ceiling exceeded (50 renders/hour)." };
    }
    hourList.push(now);
    userHourTimestamps.set(userId, hourList);
  }

  minList.push(now);
  userMinuteTimestamps.set(userId, minList);
  return { allowed: true };
}

async function countActiveJobs(userId: string): Promise<number> {
  if (db) {
    try {
      const snap = await db
        .collection("videos")
        .where("userId", "==", userId)
        .where("status", "in", ["queued", "processing"])
        .get();
      return snap.size;
    } catch {
      // Non-fatal fallback to 0 if index/query unavailable
    }
  }
  return 0;
}

export async function POST(req: Request) {
  let userId = "";
  let jobId = "";
  let missionId = "";
  let userRole = "USER";
  const traceId = crypto.randomUUID();

  // Per-phase admission timing: the 202 must stay inside the control-plane
  // budget, so each phase is attributable instead of one opaque number.
  const startedAt = Date.now();
  const timings: Record<string, number> = {};
  let markAt = startedAt;
  const mark = (label: string) => {
    const now = Date.now();
    timings[label] = now - markAt;
    markAt = now;
  };

  const deviceContext = extractDeviceContext(req);
  try {
    let authenticatedUser: any = null;
    const internalCaller = (req.headers.get("x-factoryos-internal-caller") || "").trim().toUpperCase();
    if (internalCaller === "SCHEDULER") {
      // Internal scheduler dispatch: only a valid shared secret is accepted (fail-closed),
      // then the job is attributed to the schedule owner with normal quota checks applied.
      const internalAuth = authenticateSchedulerCall(req);
      if ("error" in internalAuth) {
        return NextResponse.json({ error: internalAuth.error }, { status: internalAuth.status });
      }
      const owner = await UserRepository.findById(internalAuth.userId);
      if (!owner || owner.status === "DISABLED") {
        return NextResponse.json(
          { error: "Scheduler owner account not found or disabled." },
          { status: 403 },
        );
      }
      authenticatedUser = {
        uid: owner.id,
        email: owner.email,
        role: (owner.role || "USER").toUpperCase(),
        active: owner.status === "ACTIVE",
        disabled: false,
      };
    } else {
      try {
        const { user } = await verifySession(req);
        authenticatedUser = user;
        verifyWritePermission(user);
      } catch (err: any) {
        if (err.message?.includes("Read-only access") || err.status === 403) {
          return NextResponse.json({ error: err.message }, { status: 403 });
        }
      }
    }

    if (!authenticatedUser) {
      return NextResponse.json({ error: "Unauthorized. Please log in to generate videos." }, { status: 401 });
    }

    userId = authenticatedUser.uid;
    userRole = (authenticatedUser.role || "USER").toUpperCase();
    const tier = resolveTreasuryEntitlementTier(userRole);
    mark("auth");

    // Sliding-window burst rate limiting + active concurrency caps
    const rateCheck = checkSlidingWindowRateLimit(userId, userRole);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: rateCheck.reason, code: "RATE_LIMIT_EXCEEDED", traceId },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec || 60) } },
      );
    }

    const isAdminRole = userRole === "ADMIN" || userRole === "OWNER";
    const maxActive = isAdminRole ? 5 : 1;
    const activeCount = await countActiveJobs(userId);
    if (activeCount >= maxActive) {
      return NextResponse.json(
        { error: `Active render concurrency cap reached (${activeCount}/${maxActive}).`, code: "CONCURRENCY_CAP_EXCEEDED", traceId },
        { status: 429, headers: { "Retry-After": "15" } },
      );
    }

    const body = await req.json();
    const parsed = GenerateVideoRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten(), traceId },
        { status: 400 }
      );
    }

    // Idempotency-Key deduplication (24h TTL in Firestore / local cache)
    const rawIdempotencyKey = (req.headers.get("idempotency-key") || req.headers.get("x-idempotency-key") || "").trim();
    const timeBucket = Math.floor(Date.now() / 60_000);
    const idempotencyKey = rawIdempotencyKey
      ? crypto.createHash("sha256").update(`${userId}:${rawIdempotencyKey}`).digest("hex")
      : crypto
          .createHash("sha256")
          .update(`${userId}:${parsed.data.templateId || ""}:${parsed.data.topic}:${parsed.data.contentEngine || ""}:${timeBucket}`)
          .digest("hex");

    const cachedLocal = localIdempotencyCache.get(idempotencyKey);
    if (cachedLocal && cachedLocal.expiresAt > Date.now()) {
      return NextResponse.json(
        {
          jobId: cachedLocal.jobId,
          videoId: cachedLocal.jobId,
          missionId: cachedLocal.missionId,
          status: cachedLocal.status,
          deduplicated: true,
          traceId,
        },
        { status: 202 },
      );
    }
    if (db) {
      try {
        const idemDoc = await db.collection("idempotency_keys").doc(idempotencyKey).get();
        if (idemDoc.exists) {
          const idemData = idemDoc.data() as any;
          if (idemData?.expiresAtMs > Date.now()) {
            return NextResponse.json(
              {
                jobId: idemData.jobId,
                videoId: idemData.jobId,
                missionId: idemData.missionId,
                status: idemData.status || "queued",
                deduplicated: true,
                traceId,
              },
              { status: 202 },
            );
          }
        }
      } catch {}
    }

    jobId = `job_${crypto.randomBytes(8).toString("hex")}`;

    missionId = `mis_${jobId.replace(/^job_/, "")}`;
    const executionAuthority =
      (process.env.EXECUTION_AUTHORITY || "factoryos").toLowerCase();

    if (executionAuthority !== "factoryos") {
      throw new Error(
        `Unsupported execution authority "${executionAuthority}". Production generation must use FactoryOS.`,
      );
    }

    // Read-only quota precheck. Admission must not boot the controller or
    // write local state on the control plane: Treasury owns the authoritative
    // generation-slot reservation, and it runs inside the mission on the
    // orchestrator. This projection-only read keeps an exhausted user from
    // queueing a job the orchestrator would have to reject.
    const quota = await getUserQuota(userId, userRole);
    if (!quota.isUnlimited && quota.isExceeded) {
      return NextResponse.json(
        {
          error: `Generation quota exhausted (used ${quota.totalUsed}/${quota.limit}).`,
          quota,
          code: "QUOTA_EXCEEDED",
        },
        { status: 429 },
      );
    }

    // Resolve and compile the Content Engine configuration before content
    // generation. The compiled ProductionSpec becomes the mission snapshot.
    const PUBLIC_V1_ENGINES = new Set(["quiz", "facts", "history", "guess-flag", "guess_flag", "psychology", "why-you-do-this", "coding", "code", "coding-tech", "guess-logo", "guess_logo"]);
    const engineId =
      parsed.data.engineId ||
      parsed.data.contentEngine ||
      (parsed.data.contentType === "QUIZ_SHORTS" ? "quiz" : "facts");
    const normalizedEngineId = engineId.trim().toLowerCase();
    const experimentalEnabled = process.env.SHORTFORGE_ENABLE_EXPERIMENTAL_ENGINES === "true";
    if (!PUBLIC_V1_ENGINES.has(normalizedEngineId) && !isAdminRole && !experimentalEnabled) {
      return NextResponse.json(
        {
          error: `Content engine "${engineId}" is Coming Soon. Live engines: Quiz, Facts, History, Guess the Flag, Psychology, Coding & Tech, and Guess the Logo.`,
          code: "ENGINE_COMING_SOON",
          traceId,
        },
        { status: 400 },
      );
    }
    const engineDef = await EngineRegistry.getEngine(engineId);

    if (!engineDef) {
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
      parsed.data.contentEngine === "quiz" ||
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
      contentEngine: engineId,
      contentType: isQuizContent
        ? "QUIZ_SHORTS"
        : engineId === "history"
          ? "HISTORY"
          : engineId === "facts"
            ? "FACTS"
            : engineId === "guess-flag" || engineId === "guess_flag"
              ? "GUESS_FLAG"
              : engineId === "psychology" || engineId === "why-you-do-this"
                ? "PSYCHOLOGY"
                : engineId === "coding" || engineId === "code" || engineId === "coding-tech"
                  ? "CODING"
                  : engineId === "guess-logo" || engineId === "guess_logo"
                    ? "GUESS_LOGO"
                    : parsed.data.contentType || "MOTIVATIONAL",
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
    mark("spec");

    // Execution token: strong crypto — never jobId fallback (const-time compared in callback)
    const executionToken = crypto.randomBytes(32).toString("hex");
    finalPayload.executionToken = executionToken;
    finalPayload.status = "queued";
    finalPayload.dispatchedAt = new Date().toISOString();

    finalPayload.missionId = missionId;
    finalPayload.executionAuthority = executionAuthority;
    finalPayload.traceId = traceId;

    // Preflight floor health in non-production before admitting a 202 job.
    const preflight = await checkFloorHealthPreflight();
    if (!preflight.ok) {
      const summary = preflight.unhealthyFloors
        .map((f) => `${f.floor} (${f.url}: ${f.reason})`)
        .join("; ");
      return NextResponse.json(
        {
          error: `Floor preflight failed: ${summary}`,
          code: "FLOOR_PREFLIGHT_FAILED",
          unhealthyFloors: preflight.unhealthyFloors,
        },
        { status: 503 },
      );
    }

    // One committed batch: the manifest and its queue request become durable
    // before any 202 is returned, so a client can never poll a ghost job.
    await admitMission({ jobId, missionId, manifest: finalPayload });
    const expiresAtMs = Date.now() + IDEMPOTENCY_TTL_MS;
    localIdempotencyCache.set(idempotencyKey, { jobId, missionId, status: "queued", expiresAt: expiresAtMs });
    if (db) {
      await db.collection("idempotency_keys").doc(idempotencyKey).set({
        jobId,
        missionId,
        userId,
        status: "queued",
        createdAt: new Date().toISOString(),
        expiresAtMs,
      }).catch(() => {});
    }
    mark("persist");

    // Non-blocking <5s cold-wake admission when ORCHESTRATOR_URL (box1) is sleeping.
    const orchestratorUrl = (process.env.ORCHESTRATOR_URL || "").trim().replace(/\/+$/, "");
    if (orchestratorUrl) {
      const { probeOrchestratorHealth, wakeFleetCascade } = await import("@/lib/instabox/wake-client");
      const box1Awake = await probeOrchestratorHealth(orchestratorUrl, 3000);
      if (!box1Awake) {
        await saveJobManifest(jobId, { status: "queued" }).catch(() => {});
        void Promise.race([
          wakeFleetCascade({ healthTimeoutMs: 1500, peerTimeoutMs: 1500 }),
          new Promise((r) => setTimeout(r, 3500)),
        ]).catch(() => {});
        timings.total = Date.now() - startedAt;
        return NextResponse.json(
          {
            jobId,
            videoId: jobId,
            missionId,
            traceId,
            status: "waking_fleet",
            waking: ["box1"],
            authority: "factoryos",
            timingsMs: timings,
          },
          { status: 202 },
        );
      }
    }

    // FactoryOS is the sole execution authority. Admission persists the job and
    // hands the mission to the orchestrator; Treasury reserves the generation
    // slot inside that mission. The client polls /api/job-status, which reads
    // the manifest the orchestrator updates.
    const handOff = await handOffMission(jobId);
    mark("handoff");
    if (!handOff.ok) {
      const reason = `Orchestrator hand-off failed: ${handOff.reason}`;
      await saveJobManifest(jobId, { status: "failed", error: reason });
      return NextResponse.json(
        { error: reason, jobId, code: "ORCHESTRATOR_UNREACHABLE" },
        { status: 503 },
      );
    }

    timings.total = Date.now() - startedAt;
    console.log("[generate-video] admission timings", JSON.stringify({ traceId, jobId, missionId, timings }));
    return NextResponse.json(
      {
        jobId,
        videoId: jobId,
        missionId,
        traceId,
        status: "queued",
        authority: "factoryos",
        execution: handOff.mode,
        timingsMs: timings,
      },
      { status: 202 },
    );

  } catch (err: any) {
    console.error("[generate-video] admission failed:", err?.stack ?? err);
    return NextResponse.json(
      { error: err?.message ?? "Failed to generate video" },
      { status: 500 }
    );
  }
}
