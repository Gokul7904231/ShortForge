/**
 * Mission execution host side of the hand-off.
 *
 * Admission (Vercel) only persists the job and enqueues it. Everything that
 * costs time or needs a writable host — content generation, LLM refinements,
 * the F01-F07 DAG, render, CAS, delivery — happens here, on the orchestrator.
 * Progress is written to the job manifest, which is what /api/job-status reads.
 */

import { readJobManifest, saveJobManifest } from "./jobs-history";
import { validateContent } from "./content-pipeline";
import { validateQuizContent } from "./quiz/validate-quiz-content";
import { finishMissionRequest } from "./mission-queue";
import { wakeMachine } from "./instabox/wake";
import { stageTtsTimeoutSeconds } from "./tts-stage-deadline";

// The content phase used to sit in the HTTP request and could burn minutes in
// provider backoff. Cap it: past the budget the best-so-far draft proceeds.
const CONTENT_BUDGET_MS = Number(process.env.FACTORYOS_CONTENT_BUDGET_MS || 90_000);
const MAX_REFINE_ATTEMPTS = Number(process.env.FACTORYOS_MAX_REFINE_ATTEMPTS || 2);

interface ContentResult {
  script: string;
  scenes: Array<{ contactText: string; imagePrompt: string }>;
  quizData?: any;
}

function derivedScore(result: { hookScore?: number; sceneQualityScore?: number }): number {
  return (result.hookScore ?? 0) * 0.5 + (result.sceneQualityScore ?? 0) * 0.5;
}

/** Hard wall-clock bound for one phase; past it the phase fails closed. */
async function withBudget<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what} exceeded the ${Math.round(ms / 1000)}s content budget`)),
      ms,
    );
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Generate (and, when needed, refine) the content for one admitted job.
 * Bounded by wall clock and by attempt count — never unbounded provider retries.
 */
export async function generateContent(job: any, treasuryContext?: any): Promise<ContentResult> {
  const topic = String(job.topic || "Untitled");
  const style = job.style;
  const durationSeconds = Number(job.durationSeconds || 45);
  const isQuiz = job.contentType === "QUIZ_SHORTS";
  const deadline = Date.now() + CONTENT_BUDGET_MS;

  if (isQuiz) {
    const supplied = job.quizData;
    if (supplied?.hook && Array.isArray(supplied?.questions) && supplied.questions.length > 0) {
      return { script: supplied.hook, scenes: [], quizData: supplied };
    }

    const { scriptAgent } = await import("../agents/script-agent");
    const draft: any = await withBudget(
      scriptAgent({
        topic,
        durationSeconds,
        style,
        contentType: "QUIZ_SHORTS",
        treasuryContext,
      }),
      CONTENT_BUDGET_MS,
      "Quiz content generation",
    );
    const quizData = {
      hook: draft?.hook ?? "",
      questions: draft?.questions ?? [],
      title: draft?.title ?? job.title ?? topic,
      description: draft?.description ?? "",
      hashtags: draft?.hashtags ?? [],
    };
    const validation = validateQuizContent({ hook: quizData.hook, questions: quizData.questions });
    if (!validation.approved) {
      const err: any = new Error("Quiz content rejected");
      err.code = (validation as any).code ?? "VALIDATION_FAILED";
      err.details = validation;
      throw err;
    }
    return { script: quizData.hook, scenes: [], quizData };
  }

  const suppliedScenes = Array.isArray(job.scenes) ? job.scenes : [];
  if (suppliedScenes.length > 0) {
    // Caller-supplied scenes skip generation entirely — same precedence as before.
    return {
      script: job.script || suppliedScenes.map((s: any) => s.text ?? s.contactText ?? "").join("\n"),
      scenes: suppliedScenes.map((s: any) => ({
        contactText: s.contactText ?? s.text ?? "",
        imagePrompt: s.imagePrompt ?? "",
      })),
    };
  }

  const { scriptAgent } = await import("../agents/script-agent");
  const draft: any = await withBudget(
    scriptAgent({ topic, durationSeconds, style, treasuryContext }),
    CONTENT_BUDGET_MS,
    "Content generation",
  );
  let scenes = (draft?.scenes ?? []).map((s: any) => ({
    contactText: s.contactText,
    imagePrompt: s.imagePrompt,
  }));
  let script = scenes.map((s: any) => s.contactText).join("\n");

  const hook = String(script).split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  const validation = await validateContent({
    topic,
    script,
    hook,
    scenes: scenes.map((s: any) => ({ text: s.contactText ?? "", imagePrompt: s.imagePrompt ?? "" })),
    hashtags: [],
    treasuryContext,
  }).catch((e: any) => ({
    approved: false,
    score: 0,
    errors: [e?.message ?? "Validation failed"],
    warnings: [],
  }));

  if (!validation.approved && Date.now() < deadline) {
    const { autoRefinePipeline } = await import("./auto-refine-pipeline");
    // A slow or rate-limited provider must not sink a job that already has a
    // usable draft: on budget expiry the draft goes through unchanged.
    const refined = await withBudget(
      autoRefinePipeline({
        topic,
        style,
        hook,
        script,
        scenes: scenes.map((s: any) => ({ text: s.contactText, imagePrompt: s.imagePrompt })),
        provider: undefined,
        treasuryContext,
        maxAttempts: MAX_REFINE_ATTEMPTS,
        maxWallClockMs: Math.max(5_000, deadline - Date.now()),
      }),
      Math.max(5_000, deadline - Date.now()),
      "Content refinement",
    ).catch((err: any) => {
      console.warn(`[mission] refinement skipped: ${err?.message ?? err}`);
      return null;
    });
    if (refined && (refined.approved || derivedScore(refined) >= derivedScore(validation as any))) {
      script = refined.script;
      scenes = refined.scenes.map((s: any) => ({ contactText: s.text, imagePrompt: s.imagePrompt }));
    }
  }

  return { script, scenes };
}

/**
 * Run one queued job to completion on this host. Safe to call twice: the target
 * manifest and the queue document make the second call a no-op for the DAG.
 */
export async function runQueuedMission(jobId: string): Promise<{ missionId: string }> {
  const job: any = await readJobManifest(jobId);
  if (!job) throw new Error(`[mission] Unknown job ${jobId}`);

  const { getFactoryOSController } = await import("./overseer/factoryos-runtime");
  const { TreasuryQuotaAdmission } = await import(
    "../factoryos/core/treasury/TreasuryQuotaAdmission"
  );
  const controller = await getFactoryOSController();
  if (!controller?.overseer) throw new Error("[mission] Overseer control plane is unavailable");
  if (!controller.treasuryService) {
    throw new Error(
      "[mission] TreasuryService is unavailable; generation requires the Treasury economic admission path",
    );
  }

  const missionId = job.missionId || `mis_${jobId.replace(/^job_/, "")}`;
  const prepared = controller.overseer.prepareEconomicCommand({
    command: `Generate Video: ${job.topic ?? jobId}`,
    missionId,
    mode: "autonomous",
  });

  // The orchestrator owns the economic gate: admission on the control plane
  // only ran a read-only quota precheck. Re-open a frozen factory account the
  // same way admission used to, so a freeze cannot wedge every job.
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

  const quotaAdmission = new TreasuryQuotaAdmission(controller.treasuryService);
  const quotaReservation = await quotaAdmission.reserveGenerationSlot({
    userId: job.userId,
    role: job.tier || "BASIC",
    jobId,
    missionId,
    runId: prepared.runId,
    overseerCommandId: prepared.overseerCommandId,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  });

  const admissionPatch: Record<string, any> = {
    overseerCommandId: prepared.overseerCommandId,
  };
  if (quotaReservation.reservation?.reservationId) {
    admissionPatch.treasuryQuotaReservationId = quotaReservation.reservation.reservationId;
  }
  await saveJobManifest(jobId, admissionPatch);

  const treasuryContext = {
    treasuryService: controller.treasuryService,
    accountId: process.env.FACTORYOS_TREASURY_ACCOUNT_ID || "factoryos",
    overseerCommandId: prepared.overseerCommandId,
    missionId,
    runId: prepared.runId,
    floorId: "floor02_scripting",
    taskId: `${jobId}:model`,
    scopeFingerprint: jobId,
    priority: "NORMAL" as const,
    maxRetries: 0,
    maxCostUsd: Number(process.env.FACTORYOS_MAX_INFERENCE_RESERVATION_USD || "0.10"),
    subtask: "content_generation",
  };

  try {
    // The content phase is real work the user is waiting on; show it instead of
    // sitting at 0 % until the first DAG node settles.
    await saveJobManifest(jobId, { status: "processing", progress: 2 } as any);

    const content = await generateContent(job, treasuryContext);
    await saveJobManifest(jobId, {
      script: content.script,
      scenes: content.scenes,
      quizData: content.quizData ?? job.quizData,
      ttsTimeoutSeconds: stageTtsTimeoutSeconds(content.script, "kokoro", CONTENT_BUDGET_MS),
      status: "processing",
      progress: 6,
    } as any);

    await controller.startMission(
      {
        missionId,
        goal: `Generate Video: ${job.topic ?? jobId}`,
        objective: `Execute 6-Floor DAG for Job ${jobId}`,
        owner: job.userId,
        scope: {
          jobId,
          missionId,
          executionToken: job.executionToken,
          tier: job.tier,
          userId: job.userId,
          topic: job.topic,
          style: job.style,
          templateId: job.templateId,
          templateVersion: job.templateVersion,
          contentEngine: job.contentEngine,
          formatFamily: job.formatFamily,
          userInputs: job.userInputs,
          productionSpec: job.productionSpec,
          renderProfile: job.renderProfile,
          contentType: job.contentType,
          quizData: content.quizData ?? job.quizData,
          script: content.script,
          scenes: content.scenes,
          // Single source of truth: the TTS stage deadline Python uses verbatim.
          ttsTimeoutSeconds: stageTtsTimeoutSeconds(content.script, "kokoro", CONTENT_BUDGET_MS),
          engineSnapshot: job.engineSnapshot,
          overseerCommandId: prepared.overseerCommandId,
          treasuryQuotaReservationId:
            quotaReservation.reservation?.reservationId ||
            job.treasuryQuotaReservationId,
        },
      },
      prepared,
    );

    await finishMissionRequest(jobId, "completed");
    return { missionId };
  } catch (err: any) {
    const message = err?.message ?? "Mission execution failed";
    // A mission that never settled must not consume the user's slot.
    if (quotaReservation.reservation?.reservationId) {
      await quotaAdmission
        .releaseGenerationSlot(
          quotaReservation.reservation.reservationId,
          job.userId,
          job.tier || "BASIC",
          jobId,
        )
        .catch(() => {});
    }
    await saveJobManifest(jobId, { status: "failed", error: message } as any).catch(() => {});
    await finishMissionRequest(jobId, "failed", message).catch(() => {});
    throw err;
  }
}

export interface HandOffResult {
  ok: boolean;
  mode: "dispatch" | "in-process";
  reason?: string;
  wake?: string;
}

/**
 * Admission-side hand-off. With ORCHESTRATOR_URL set the mission is pushed to
 * the orchestrator (wake first, then a bounded POST). Without it the mission
 * runs on this host — the local dev / single-box arrangement.
 */
export async function handOffMission(jobId: string): Promise<HandOffResult> {
  const orchestratorUrl = (process.env.ORCHESTRATOR_URL || "").replace(/\/+$/, "");
  if (!orchestratorUrl) {
    void runQueuedMission(jobId).catch((err: any) =>
      console.error(`[mission] in-process job ${jobId} failed:`, err?.message ?? err),
    );
    return { ok: true, mode: "in-process" };
  }

  const machine = process.env.INSTABOX_ORCHESTRATOR_MACHINE || "";
  let wakeNote = "skipped";
  if (machine) {
    const woke = await wakeMachine(machine);
    wakeNote = woke.ok ? `awake (${woke.state ?? "running"})` : `wake failed: ${woke.reason}`;
    if (!woke.ok) {
      // A paused orchestrator cannot accept the mission; fail closed with the
      // reason instead of pretending the job was queued.
      return { ok: false, mode: "dispatch", reason: wakeNote };
    }
  }

  // Workers are woken best-effort at dispatch: a missing worker degrades the
  // fleet, it must not fail the admission that already reserved quota.
  const workers = (process.env.INSTABOX_WORKER_MACHINES || "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  for (const worker of workers) {
    void wakeMachine(worker, 10_000).then((r) => {
      if (!r.ok) console.warn(`[mission] worker ${worker} wake failed: ${r.reason}`);
    });
  }

  const secret = process.env.MISSION_INTAKE_SECRET || process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET || "";
  if (!secret) {
    return { ok: false, mode: "dispatch", reason: "MISSION_INTAKE_SECRET is not configured", wake: wakeNote };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(process.env.MISSION_INTAKE_TIMEOUT_MS || 15_000));
  try {
    const res = await fetch(`${orchestratorUrl}/api/missions/intake`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-mission-intake-secret": secret },
      body: JSON.stringify({ jobId }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        mode: "dispatch",
        reason: `orchestrator rejected the mission (HTTP ${res.status}): ${text.slice(0, 200)}`,
        wake: wakeNote,
      };
    }
    return { ok: true, mode: "dispatch", wake: wakeNote };
  } catch (err: any) {
    return {
      ok: false,
      mode: "dispatch",
      reason:
        err?.name === "AbortError"
          ? "orchestrator did not answer the hand-off in time"
          : err?.message || "orchestrator hand-off failed",
      wake: wakeNote,
    };
  } finally {
    clearTimeout(timer);
  }
}
