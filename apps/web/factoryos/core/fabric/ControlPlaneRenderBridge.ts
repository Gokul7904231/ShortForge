import fs from "fs";
import path from "path";
import crypto from "crypto";
import { ensureWorkerCapacity } from "../compute/instabox/workerWake";
import { TARGET_WORKER_NODES, isBlockedInstaBoxNode } from "../../../lib/instabox/wake-client";
import type { RenderExecutionResult } from "./RenderFabric";
import type { RenderArtifact, RenderIntent } from "../contracts/RenderIntentContracts";
import type { LocalRenderIntent } from "../render/LocalRenderAdapter";
import type { ExecutionReceipt } from "../compute/contracts/ComputeContracts";
import { writeSceneOverlayPng } from "./SceneOverlayRenderer";
import { renderLockedTemplateFrames, type LockedEditorialState, type LockedQuizState, type LockedRenderRequest } from "./LockedTemplateRenderer";
import { withAgentTelemetry } from "../observability/AgentRunInstrumentor";
import { exportGoSpansToLangfuse, type GoSpan } from "../observability/LangfuseExporter";
import { validateRenderManifestV1 } from "./RenderManifestV1";

function makeTraceParent(traceId?: string): { traceId: string; header: string } {
  const tid =
    traceId && /^[0-9a-f]{32}$/i.test(traceId)
      ? traceId.toLowerCase()
      : crypto.randomBytes(16).toString("hex");
  const sid = crypto.randomBytes(8).toString("hex");
  return { traceId: tid, header: `00-${tid}-${sid}-01` };
}

function fetchAndExportGoTrace(url: string, jobId: string, traceId?: string): void {
  if (!url) return;
  void fetch(`${url}/api/v1/jobs/${encodeURIComponent(jobId)}/trace`, {
    method: "GET",
    headers: authHeaders(),
    signal: AbortSignal.timeout(3000),
  })
    .then(async (res) => {
      if (!res.ok) return;
      const body = (await res.json()) as { traceId?: string; spans?: GoSpan[] };
      if (Array.isArray(body.spans) && body.spans.length > 0) {
        exportGoSpansToLangfuse(body.traceId || traceId || jobId, jobId, jobId, body.spans);
      }
    })
    .catch(() => {
      // Non-blocking: trace fetch failure must never fail a render.
    });
}

export interface ControlPlaneRenderTelemetry {
  floors?: Record<string, string>;
  merkle_cache_hits?: number;
  dirty_shards?: number;
  active_workers?: string[];
  av_drift_ms?: number;
  sha256?: string;
  f07_verdict?: string;
  f07_receipt?: {
    content_sha256?: string;
    ed25519_signature?: string;
    public_key_hex?: string;
    key_id?: string;
    passed?: boolean;
    verified_at_unix_ms?: number;
  } | null;
}

export interface ControlPlaneRenderJob {
  jobId: string;
  status: string;
  progress?: number;
  videoUrl?: string;
  outputPath?: string;
  byteLength?: number;
  durationSeconds?: number;
  error?: string;
  telemetry?: ControlPlaneRenderTelemetry;
}

export interface ControlPlaneScenePayload {
  scene_id: string;
  narration_text?: string;
  duration_seconds?: number;
  audio_track?: {
    track_id?: string;
    audio_path?: string;
    audio_url?: string;
    start_seconds?: number;
    source_in_seconds?: number;
    duration_seconds?: number;
    volume?: number;
  };
  audio_tracks?: Array<{
    track_id?: string;
    audio_path?: string;
    audio_url?: string;
    start_seconds?: number;
    source_in_seconds?: number;
    duration_seconds?: number;
    volume?: number;
  }>;
  audio_path?: string;
  audio_url?: string;
  imageUrl?: string;
  overlayUrl?: string;
  captionsAssUrl?: string;
  background?: unknown;
  shots?: Array<{
    id?: string;
    recipe_id?: string;
    props?: Record<string, unknown>;
  }>;
}

export interface ControlPlaneRenderManifest {
  schemaVersion: "1.0";
  jobId: string;
  manifestVersion: string;
  scenes: ControlPlaneScenePayload[];
  localRenderIntent?: {
    project_id?: string;
    title?: string;
    output_path?: string;
    scenes: ControlPlaneScenePayload[];
    output?: { width: number; height: number; fps: number };
    metadata?: Record<string, unknown>;
  };
  audio?: {
    path?: string;
    url?: string;
    sha256?: string;
    durationSeconds?: number;
  };
  consumedAudioPath?: string;
  consumedAudioUrl?: string;
  consumedAudioSha256?: string;
  timingLedger?: unknown;
  durationSeconds?: number;
  resolution?: { width: number; height: number };
  fps?: number;
}

export function getControlPlaneUrl(): string {
  return (process.env.SF_CONTROL_PLANE_URL || "").trim().replace(/\/+$/, "");
}

export function isControlPlaneRenderEnabled(): boolean {
  return getControlPlaneUrl().length > 0;
}

export function getControlPlaneToken(): string {
  return (
    (process.env.SF_CONTROL_PLANE_TOKEN || "").trim() ||
    (process.env.RENDER_WORKER_SECRET || "").trim()
  );
}

function authHeaders(): Record<string, string> {
  const token = getControlPlaneToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function normalizeScene(raw: any): ControlPlaneScenePayload {
  const scene: ControlPlaneScenePayload = {
    scene_id: String(raw?.scene_id ?? raw?.sceneId ?? raw?.id ?? ""),
  };
  const narration = raw?.narration_text ?? raw?.narration ?? raw?.text ?? raw?.contactText;
  if (typeof narration === "string" && narration) scene.narration_text = narration;
  const dur = Number(raw?.duration_seconds ?? raw?.durationSeconds);
  if (Number.isFinite(dur) && dur > 0) scene.duration_seconds = dur;
  if (raw?.audio_track && typeof raw.audio_track === "object") {
    const t = raw.audio_track;
    scene.audio_track = {
      track_id: t.track_id,
      audio_path: t.audio_path ?? t.audioPath,
      audio_url: t.audio_url ?? t.audioUrl,
      start_seconds: t.start_seconds ?? t.startSeconds,
      source_in_seconds: t.source_in_seconds ?? t.sourceInSeconds,
      duration_seconds: t.duration_seconds ?? t.durationSeconds,
      volume: t.volume,
    };
  }
  if (Array.isArray(raw?.audio_tracks)) {
    scene.audio_tracks = raw.audio_tracks.map((t: any) => ({
      track_id: t?.track_id,
      audio_path: t?.audio_path ?? t?.audioPath,
      audio_url: t?.audio_url ?? t?.audioUrl,
      start_seconds: t?.start_seconds ?? t?.startSeconds,
      source_in_seconds: t?.source_in_seconds ?? t?.sourceInSeconds,
      duration_seconds: t?.duration_seconds ?? t?.durationSeconds,
      volume: t?.volume,
    }));
  }
  if (typeof raw?.audio_path === "string" && raw.audio_path) scene.audio_path = raw.audio_path;
  if (typeof raw?.audio_url === "string" && raw.audio_url) scene.audio_url = raw.audio_url;
  if (typeof raw?.imageUrl === "string" && raw.imageUrl) {
    scene.imageUrl = raw.imageUrl;
  } else if (raw?.background && typeof raw.background === "object" && typeof raw.background.value === "string" && raw.background.value.trim()) {
    scene.imageUrl = raw.background.value.trim();
  }
  if (typeof raw?.overlayUrl === "string" && raw.overlayUrl.trim()) {
    scene.overlayUrl = raw.overlayUrl.trim();
  }
  if (typeof raw?.captionsAssUrl === "string" && raw.captionsAssUrl.trim()) {
    scene.captionsAssUrl = raw.captionsAssUrl.trim();
  }
  if (raw?.background !== undefined) scene.background = raw.background;
  if (Array.isArray(raw?.shots)) scene.shots = raw.shots;
  return scene;
}

export function buildControlPlaneManifest(params: {
  jobId: string;
  missionId?: string;
  renderIntent: RenderIntent;
  localRenderIntent?: LocalRenderIntent;
  scenes?: any[];
  timingLedger?: unknown;
  audioPath?: string;
  audioUrl?: string;
  audioSha256?: string;
  durationSeconds?: number;
}): ControlPlaneRenderManifest {
  const local = params.localRenderIntent;
  const sourceScenes =
    local && Array.isArray(local.scenes) && local.scenes.length > 0
      ? local.scenes
      : Array.isArray(params.scenes)
        ? params.scenes
        : [];
  const normalizedScenes = sourceScenes.map(normalizeScene).filter((s) => s.scene_id.length > 0);

  // Inherit verified F03 job visuals onto structural beats (intro/outro/countdown)
  // that lack their own image. If the job has zero verified visuals, leave empty
  // so Go render.go fails closed with RENDER_VISUAL_SOURCE_MISSING.
  const extractVisual = (s: ControlPlaneScenePayload): string | undefined => {
    if (typeof s.imageUrl === "string" && s.imageUrl.trim()) return s.imageUrl.trim();
    const bg = s.background as Record<string, unknown> | string | undefined;
    if (typeof bg === "string" && bg.trim()) return bg.trim();
    if (bg && typeof bg === "object") {
      for (const k of ["imageUrl", "image_url", "url", "path", "value"] as const) {
        const v = bg[k];
        if (typeof v === "string" && v.trim()) return v.trim();
      }
    }
    return undefined;
  };
  const verifiedVisuals = normalizedScenes.map(extractVisual);
  const firstVisual = verifiedVisuals.find((v): v is string => Boolean(v));
  const lastVisual = [...verifiedVisuals].reverse().find((v): v is string => Boolean(v));
  let prevVisual: string | undefined;
  const scenes = normalizedScenes.map((s, idx) => {
    const own = verifiedVisuals[idx];
    let updated: ControlPlaneScenePayload = s;
    if (own) {
      prevVisual = own;
    } else if (firstVisual) {
      const id = s.scene_id.toLowerCase();
      const isOutro = /(^|_)(outro|cta|ending)$/.test(id) || idx === normalizedScenes.length - 1;
      const isIntro = idx === 0 || /(^|_)(intro|hook|opening)$/.test(id);
      const inherited = isOutro ? lastVisual : isIntro ? firstVisual : prevVisual || firstVisual;
      if (inherited) {
        prevVisual = inherited;
        updated = { ...updated, imageUrl: inherited };
      }
    }

    // Generate crisp 1080x1920 RGBA UI card PNG for the 4-layer Go compositor.
    // Narration NEVER auto-generates burned .ass subtitles (captionsAssUrl stays omitted).
    const safeId = String(params.jobId || "job").replace(/[^a-zA-Z0-9._-]+/g, "_");
    const layerDir = path.join(process.cwd(), "data", "renders", "layers", safeId);
    const firstShot = Array.isArray(updated.shots) ? updated.shots[0] : undefined;
    const shotProps = (firstShot?.props && typeof firstShot.props === "object" ? firstShot.props : {}) as Record<string, unknown>;
    const recipeId = String(firstShot?.recipe_id || updated.scene_id || "");
    const isReveal = /reveal|explanation/i.test(recipeId) || /reveal|explanation/i.test(updated.scene_id);
    const rawOptions = Array.isArray(shotProps.options)
      ? shotProps.options
      : Array.isArray(shotProps.choices)
        ? shotProps.choices
        : [];
    const options = rawOptions.map((o) => (typeof o === "string" ? o : String((o as any)?.text ?? (o as any)?.label ?? ""))).filter(Boolean).slice(0, 4);
    let correctIndex: number | undefined;
    const rawIdx = shotProps.correctIndex ?? shotProps.correct_index ?? shotProps.correctOptionIndex;
    if (typeof rawIdx === "number" && Number.isFinite(rawIdx)) {
      correctIndex = rawIdx;
    } else if (typeof shotProps.correctAnswer === "string" && options.length > 0) {
      const ca = shotProps.correctAnswer.trim().toLowerCase();
      const letterIdx = ["a", "b", "c", "d"].indexOf(ca);
      correctIndex = letterIdx >= 0 ? letterIdx : options.findIndex((o) => o.trim().toLowerCase() === ca);
      if (correctIndex < 0) correctIndex = undefined;
    }
    const headline = String(shotProps.question || shotProps.headline || shotProps.title || updated.narration_text || "").trim();
    const explanation = typeof shotProps.explanation === "string" ? shotProps.explanation.trim() : undefined;

    if (!updated.overlayUrl && (headline || options.length > 0)) {
      try {
        const isQuiz = options.length > 0 || /quiz/i.test(updated.scene_id) || /quiz/i.test(recipeId);
        const badge = isQuiz ? "QUIZ" : /history/i.test(updated.scene_id) ? "HISTORY" : "SCIENCE FACTS";
        const overlayPath = path.join(layerDir, `scene_${String(idx).padStart(2, "0")}_overlay.png`);
        writeSceneOverlayPng(overlayPath, {
          sceneId: updated.scene_id,
          headline: headline.slice(0, 96),
          badge,
          stepLabel: `${idx + 1} / ${normalizedScenes.length}`,
          options: options.length > 0 ? options : undefined,
          correctIndex: isReveal ? correctIndex : undefined,
          isReveal,
          explanation: isReveal ? explanation : undefined,
        });
        updated = { ...updated, overlayUrl: overlayPath };
      } catch {
        // Leave unset so caller/test sees failure explicitly rather than faking an overlay.
      }
    }
    return updated;
  });

  const firstAudioTrack = scenes.find((s) => s.audio_track?.audio_path || s.audio_track?.audio_url)
    ?.audio_track;
  // Never promote a single scene's short narration clip into the global master audioPath
  // when multiple scenes exist (Go render.go seeks into globalPath by cumulative cursor).
  const sceneFallbackAudio =
    scenes.length <= 1
      ? (firstAudioTrack?.audio_path || "").trim() || (firstAudioTrack?.audio_url || "").trim()
      : "";
  const rawAudio =
    (params.audioPath || "").trim() ||
    (params.audioUrl || "").trim() ||
    sceneFallbackAudio ||
    params.renderIntent.tracks.audioTracks[0]?.src ||
    "";
  const audioUrl = (params.audioUrl || (rawAudio.startsWith("http://") || rawAudio.startsWith("https://") ? rawAudio : "")).trim();
  const audioPath = rawAudio && !audioUrl ? rawAudio : params.audioPath?.trim() || "";
  const audio =
    audioPath || audioUrl
      ? {
          ...(audioPath ? { path: audioPath } : {}),
          ...(audioUrl ? { url: audioUrl } : {}),
          ...(params.audioSha256 ? { sha256: params.audioSha256 } : {}),
        }
      : undefined;

  const output = local?.output;
  const manifest: ControlPlaneRenderManifest = {
    schemaVersion: "1.0",
    jobId: params.jobId,
    manifestVersion: "2.0",
    scenes,
    ...(local
      ? {
          localRenderIntent: {
            project_id: local.project_id,
            title: local.title,
            output_path: local.output_path,
            scenes,
            output: {
              width: output?.width || params.renderIntent.resolution.width || 1080,
              height: output?.height || params.renderIntent.resolution.height || 1920,
              fps: output?.fps || params.renderIntent.fps || 30,
            },
            ...(local.metadata ? { metadata: local.metadata as Record<string, unknown> } : {}),
          },
        }
      : {}),
    ...(audio ? { audio } : {}),
    ...(audioPath ? { consumedAudioPath: audioPath } : {}),
    ...(audioUrl ? { consumedAudioUrl: audioUrl } : {}),
    ...(params.audioSha256 ? { consumedAudioSha256: params.audioSha256 } : {}),
    ...(params.timingLedger ? { timingLedger: params.timingLedger } : {}),
    durationSeconds: params.durationSeconds ?? params.renderIntent.durationSeconds,
    resolution: {
      width: params.renderIntent.resolution?.width || 1080,
      height: params.renderIntent.resolution?.height || 1920,
    },
    fps: params.renderIntent.fps || 30,
  };
  return manifest;
}

async function fetchControlPlaneXRay(url: string): Promise<{ activeWorkers?: string[] } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${url}/api/v1/xray`, { method: "GET", signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as { activeWorkers?: string[] };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function workerHasCapacity(activeWorkers: string[] | undefined, targets: string[]): boolean {
  if (!Array.isArray(activeWorkers)) return false;
  const targetSet = new Set(targets);
  return activeWorkers.some((w) => {
    const normalized = String(w || "").trim().toLowerCase().replace(/^instabox-/, "");
    return targetSet.has(normalized) && !isBlockedInstaBoxNode(w);
  });
}

export async function wakeControlPlaneWorkers(url = getControlPlaneUrl()): Promise<boolean> {
  const targets = TARGET_WORKER_NODES.filter((n) => !isBlockedInstaBoxNode(n)).map((n) => String(n));
  if (targets.length === 0) return false;
  const xray = await fetchControlPlaneXRay(url);
  return ensureWorkerCapacity({
    nodeIds: targets,
    hasCapacity: () => workerHasCapacity(xray?.activeWorkers, targets),
  });
}

const RENDER_FPS = 30; // Matches defaultRenderFPS in services/sf-go/cmd/shortforge-server/render.go

export function buildCountdownSequence(
  durationSeconds: number,
  requestedStart?: number,
): Array<{ value: number; durationSeconds: number; maxValue: number }> {
  const duration = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 2;
  const start =
    typeof requestedStart === "number" && Number.isFinite(requestedStart) && requestedStart > 0
      ? Math.round(requestedStart)
      : Math.round(duration);
  const maxValue = Math.max(1, Math.min(5, start));
  const totalFrames = Math.max(maxValue, Math.round(duration * RENDER_FPS));
  const baseFrames = Math.floor(totalFrames / maxValue);
  const remainder = totalFrames % maxValue;
  return Array.from({ length: maxValue }, (_, i) => ({
    value: maxValue - i,
    durationSeconds: (baseFrames + (i < remainder ? 1 : 0)) / RENDER_FPS,
    maxValue,
  }));
}

function offsetSceneAudio(scene: ControlPlaneScenePayload, offsetSeconds: number): ControlPlaneScenePayload {
  if (offsetSeconds <= 0) return scene;
  const next: ControlPlaneScenePayload = { ...scene };
  if (scene.audio_track) {
    next.audio_track = {
      ...scene.audio_track,
      source_in_seconds: (Number(scene.audio_track.source_in_seconds) || 0) + offsetSeconds,
    };
  }
  if (Array.isArray(scene.audio_tracks)) {
    next.audio_tracks = scene.audio_tracks.map((track) => ({
      ...track,
      source_in_seconds: (Number(track.source_in_seconds) || 0) + offsetSeconds,
    }));
  }
  if (scene.audio_path) {
    next.audio_track = next.audio_track ?? { audio_path: scene.audio_path, source_in_seconds: offsetSeconds };
    delete next.audio_path;
  }
  if (scene.audio_url) {
    next.audio_track = next.audio_track ?? { audio_url: scene.audio_url, source_in_seconds: offsetSeconds };
    delete next.audio_url;
  }
  return next;
}

export async function materializeLockedTemplateManifest(manifest: ControlPlaneRenderManifest): Promise<ControlPlaneRenderManifest> {
  if (process.env.SF_LOCKED_TEMPLATES === "0") return manifest;
  const chromePath = process.env.CHROMIUM_PATH || "/usr/bin/chromium";
  if (!fs.existsSync(/*turbopackIgnore: true*/ chromePath)) return manifest;
  const scenes = manifest.scenes || [];
  if (scenes.length === 0) return manifest;

  const isQuiz = scenes.some((s) => {
    const shot = Array.isArray(s.shots) ? s.shots[0] : undefined;
    const opts = shot?.props?.options;
    return /quiz/i.test(s.scene_id) || (Array.isArray(opts) && opts.length > 0);
  });
  const kind = isQuiz ? "quiz" : "editorial";
  const safeId = String(manifest.jobId || "job").replace(/[^a-zA-Z0-9._-]+/g, "_");
  const outDir = path.join(process.cwd(), "data", "renders", "locked_frames", safeId);

  const requests: LockedRenderRequest[] = [];
  const expandedScenes: ControlPlaneScenePayload[] = [];
  const questionIndices: number[] = [];
  let qCounter = 0;
  for (const s of scenes) {
    const r = String(s.shots?.[0]?.recipe_id || s.scene_id || "").toUpperCase();
    if (/QUESTION/.test(r) || (Array.isArray(s.shots?.[0]?.props?.options) && !/COUNTDOWN|REVEAL|EXPLANATION/.test(r))) {
      qCounter++;
    }
    questionIndices.push(Math.max(1, qCounter));
  }
  const totalQ = Math.max(1, qCounter);
  const nextFramePath = () => path.join(outDir, `scene_${String(requests.length).padStart(2, "0")}.png`);
  const pushRequest = (outputPath: string, state: LockedQuizState | LockedEditorialState, scene: ControlPlaneScenePayload) => {
    requests.push({ outputPath, state });
    expandedScenes.push(scene);
  };

  scenes.forEach((s, idx) => {
    const shot = Array.isArray(s.shots) ? s.shots[0] : undefined;
    const p = (shot?.props && typeof shot.props === "object" ? shot.props : {}) as Record<string, unknown>;
    const id = String(shot?.recipe_id || s.scene_id || "").toUpperCase();

    if (kind === "quiz") {
      let mode: LockedQuizState["mode"] = "QUESTION";
      if (/INTRO/.test(id) && idx === 0) mode = "INTRO";
      else if (/OUTRO/.test(id) || (idx === scenes.length - 1 && !Array.isArray(p.options))) mode = "OUTRO";
      else if (/COUNTDOWN/.test(id)) mode = "COUNTDOWN";
      else if (/REVEAL/.test(id)) mode = "ANSWER_REVEAL";
      else if (/EXPLANATION/.test(id)) mode = "EXPLANATION";

      const rawOpts = Array.isArray(p.options) ? p.options : [];
      const options = rawOpts.map((o) => (typeof o === "string" ? o : String((o as any)?.text ?? ""))).filter(Boolean).slice(0, 4);
      const rawIdx = p.correctIndex ?? p.correct_index ?? p.correctOptionIndex;
      const correctIndex = typeof rawIdx === "number" ? rawIdx : undefined;

      const baseState: LockedQuizState = {
        mode,
        backgroundUrl: s.imageUrl,
        category: typeof p.category === "string" ? p.category : "QUIZ",
        title: typeof p.title === "string" ? p.title : (mode === "OUTRO" ? "QUIZ COMPLETED" : manifest.localRenderIntent?.title || "QUIZ"),
        subtitle: typeof p.subtitle === "string" ? p.subtitle : (mode === "OUTRO" ? `How many did you get right out of ${totalQ}?` : `Can you score ${totalQ} out of ${totalQ}?`),
        cta: typeof p.cta === "string" ? p.cta : "Comment your score & Subscribe!",
        questionIndex: questionIndices[idx],
        totalQuestions: totalQ,
        question: String(p.question || p.headline || s.narration_text || ""),
        options,
        correctIndex,
        explanation: typeof p.explanation === "string" ? p.explanation : undefined,
      };

      if (mode === "COUNTDOWN") {
        const rawDuration = Number(s.duration_seconds);
        const sequence = buildCountdownSequence(
          Number.isFinite(rawDuration) ? rawDuration : NaN,
          typeof p.countdownValue === "number" ? p.countdownValue : undefined,
        );
        const baseId = String(s.scene_id || `scene_${idx}`);
        let offset = 0;
        for (const step of sequence) {
          pushRequest(
            nextFramePath(),
            { ...baseState, countdownValue: step.value, countdownMax: step.maxValue },
            offsetSceneAudio(
              {
                ...s,
                scene_id: `${baseId}_cd${step.value}`,
                duration_seconds: step.durationSeconds,
              },
              offset,
            ),
          );
          offset += step.durationSeconds;
        }
      } else {
        pushRequest(nextFramePath(), baseState, s);
      }
    } else {
      const stateType: LockedEditorialState["stateType"] = /INTRO/.test(id) && idx === 0 ? "INTRO" : /OUTRO/.test(id) ? "OUTRO" : "BEAT";
      pushRequest(
        nextFramePath(),
        {
          mode: /history/i.test(s.scene_id) ? "history" : "facts",
          stateType,
          backgroundUrl: s.imageUrl,
          category: typeof p.category === "string" ? p.category : undefined,
          title: typeof p.title === "string" ? p.title : String(p.headline || s.narration_text || ""),
          subtitle: typeof p.subtitle === "string" ? p.subtitle : "",
          beatIndex: idx + 1,
          totalBeats: scenes.length,
          headline: String(p.headline || p.title || s.narration_text || ""),
          body: String(p.body || s.narration_text || ""),
          source: typeof p.source === "string" ? p.source : undefined,
        },
        s,
      );
    }
  });

  const framePaths = await renderLockedTemplateFrames(kind, requests);
  const updatedScenes = expandedScenes.map((s, idx) => ({
    ...s,
    imageUrl: framePaths[idx],
    overlayUrl: undefined,
    captionsAssUrl: undefined,
  }));
  return {
    ...manifest,
    scenes: updatedScenes,
    ...(manifest.localRenderIntent
      ? { localRenderIntent: { ...manifest.localRenderIntent, scenes: updatedScenes } }
      : {}),
  };
}

export async function submitControlPlaneRender(
  manifest: ControlPlaneRenderManifest,
  url = getControlPlaneUrl(),
  opts?: { beforeSubmit?: () => unknown },
): Promise<ControlPlaneRenderJob> {
  const { traceId, header: traceparent } = makeTraceParent();
  return withAgentTelemetry(
    {
      agentId: "F06-render-dispatch",
      jobId: manifest.jobId,
      missionId: manifest.jobId,
      floorId: "F06",
      traceId,
    },
    async () => {
      // Validate before materialization or any network call so malformed manifests
      // fail at t=0ms with a recorded MANIFEST_SCHEMA_REJECTED errorCode.
      validateRenderManifestV1(manifest);
      const effectiveManifest = await materializeLockedTemplateManifest(manifest);
      const validatedManifest = validateRenderManifestV1(effectiveManifest);
      if (opts?.beforeSubmit) await opts.beforeSubmit();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const res = await fetch(`${url}/api/v1/render`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            traceparent,
            ...authHeaders(),
          },
          body: JSON.stringify(validatedManifest),
          signal: controller.signal,
        });
        const text = await res.text();
        if (!res.ok) {
          throw new Error(`[ControlPlane] render submit failed HTTP ${res.status}: ${text.slice(0, 400)}`);
        }
        return JSON.parse(text) as ControlPlaneRenderJob;
      } finally {
        clearTimeout(timer);
      }
    },
  );
}

export async function waitForControlPlaneRender(
  jobId: string,
  opts: {
    url?: string;
    timeoutMs?: number;
    pollIntervalMs?: number;
    onUpdate?: (job: ControlPlaneRenderJob) => void | Promise<void>;
  } = {},
): Promise<ControlPlaneRenderJob> {
  const url = opts.url || getControlPlaneUrl();
  const timeoutMs = opts.timeoutMs ?? 10 * 60 * 1000;
  const pollIntervalMs = opts.pollIntervalMs ?? 750;
  const deadline = Date.now() + timeoutMs;
  let lastJob: ControlPlaneRenderJob | null = null;

  while (Date.now() < deadline) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${url}/api/v1/render/${encodeURIComponent(jobId)}`, {
        method: "GET",
        headers: authHeaders(),
        signal: controller.signal,
      });
      if (res.ok) {
        const job = (await res.json()) as ControlPlaneRenderJob;
        lastJob = job;
        if (opts.onUpdate) await opts.onUpdate(job);
        if (job.status === "completed") {
          fetchAndExportGoTrace(url, jobId);
          return job;
        }
        if (job.status === "failed") {
          fetchAndExportGoTrace(url, jobId);
          throw new Error(`[ControlPlane] render ${jobId} failed: ${job.error || "unknown error"}`);
        }
      }
    } catch (err: any) {
      if (err?.message?.startsWith("[ControlPlane] render ")) throw err;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
  throw new Error(
    `[ControlPlane] render ${jobId} timed out after ${Math.round(timeoutMs / 1000)}s (last status: ${lastJob?.status || "unknown"})`,
  );
}

export async function executeControlPlaneRender(
  manifest: ControlPlaneRenderManifest,
  opts: {
    onUpdate?: (job: ControlPlaneRenderJob) => void | Promise<void>;
    timeoutMs?: number;
    pollIntervalMs?: number;
  } = {},
): Promise<ControlPlaneRenderJob> {
  const url = getControlPlaneUrl();
  if (!url) throw new Error("[ControlPlane] SF_CONTROL_PLANE_URL is not set");
  // Wake runs inside submit only after manifest validation, so an invalid
  // manifest performs zero HTTP calls (not even the xray probe).
  const accepted = await submitControlPlaneRender(manifest, url, {
    beforeSubmit: () => wakeControlPlaneWorkers(url),
  });
  if (opts.onUpdate) await opts.onUpdate(accepted);
  if (accepted.status === "completed") return accepted;
  return waitForControlPlaneRender(manifest.jobId, {
    url,
    timeoutMs: opts.timeoutMs,
    pollIntervalMs: opts.pollIntervalMs,
    onUpdate: opts.onUpdate,
  });
}

// shortcut: in-RAM buffer capped at 250MB (matches ArtifactResolver.MAX_DOWNLOAD_BYTES); stream to disk if renders grow past it
const MAX_MATERIALIZE_BYTES = 250 * 1024 * 1024;

export interface MaterializedRenderVideo {
  localPath: string;
  byteLength: number;
  sha256: string;
}

/**
 * Streams a completed Go control-plane MP4 atomically into apps/web's approved
 * local storage boundary (data/renders/<jobId>/out.mp4) and verifies non-zero
 * size plus exact SHA-256 digest before handing off to F07 ArtifactResolver.
 */
export async function materializeControlPlaneRenderVideo(params: {
  jobId: string;
  expectedSha256: string;
  url?: string;
  baseDir?: string;
  timeoutMs?: number;
}): Promise<MaterializedRenderVideo> {
  const { jobId, expectedSha256 } = params;
  const safeJobId = String(jobId || "").trim();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(safeJobId)) {
    throw new Error(`[ControlPlane] invalid jobId for local materialization: ${jobId}`);
  }
  const normalizedExpected = String(expectedSha256 || "").trim().toLowerCase();
  if (!normalizedExpected) {
    throw new Error(`[ControlPlane] missing expected sha256 for job ${safeJobId}`);
  }

  const url = params.url || getControlPlaneUrl();
  if (!url) throw new Error("[ControlPlane] SF_CONTROL_PLANE_URL is not set");

  const rendersRoot = path.resolve(/*turbopackIgnore: true*/ params.baseDir || path.join(process.cwd(), "data", "renders"));
  const jobDir = path.join(/*turbopackIgnore: true*/ rendersRoot, safeJobId);
  const finalPath = path.join(/*turbopackIgnore: true*/ jobDir, "out.mp4");
  const tmpPath = path.join(/*turbopackIgnore: true*/ jobDir, `.out.mp4.${process.pid}.${Date.now()}.tmp`);
  fs.mkdirSync(/*turbopackIgnore: true*/ jobDir, { recursive: true });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 120_000);
  try {
    const res = await fetch(`${url}/api/v1/render/${encodeURIComponent(safeJobId)}/video`, {
      method: "GET",
      headers: authHeaders(),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`[ControlPlane] video fetch failed HTTP ${res.status} for job ${safeJobId}`);
    }

    const declared = Number(res.headers.get("content-length") || 0);
    if (declared > MAX_MATERIALIZE_BYTES) {
      throw new Error(`[ControlPlane] video exceeds materialization cap for job ${safeJobId}`);
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_MATERIALIZE_BYTES) {
      throw new Error(`[ControlPlane] video exceeds materialization cap for job ${safeJobId}`);
    }
    if (buf.byteLength === 0) {
      throw new Error(`[ControlPlane] downloaded video has 0 bytes for job ${safeJobId}`);
    }

    const actualSha256 = crypto.createHash("sha256").update(buf).digest("hex");
    if (actualSha256 !== normalizedExpected) {
      throw new Error(
        `[ControlPlane] downloaded video sha256 mismatch for job ${safeJobId}: expected ${normalizedExpected}, got ${actualSha256}`,
      );
    }

    fs.writeFileSync(/*turbopackIgnore: true*/ tmpPath, buf);
    fs.renameSync(/*turbopackIgnore: true*/ tmpPath, finalPath);
    return {
      localPath: finalPath,
      byteLength: buf.byteLength,
      sha256: actualSha256,
    };
  } catch (err) {
    try {
      if (fs.existsSync(/*turbopackIgnore: true*/ tmpPath)) fs.unlinkSync(/*turbopackIgnore: true*/ tmpPath);
    } catch {}
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function controlPlaneJobToRenderResult(params: {
  job: ControlPlaneRenderJob;
  renderIntent: RenderIntent;
  localRenderIntent?: LocalRenderIntent;
  executionId: string;
  startedAtMs: number;
}): RenderExecutionResult {
  const { job, renderIntent, localRenderIntent, executionId, startedAtMs } = params;
  if (job.status !== "completed") {
    throw new Error(`[ControlPlane] render did not complete: ${job.status} ${job.error || ""}`.trim());
  }
  const telemetry = job.telemetry || {};
  const sha256 = String(telemetry.sha256 || "");
  if (!sha256) throw new Error("[ControlPlane] completed job missing F07 artifact sha256");
  if (String(telemetry.f07_verdict || "").toUpperCase() !== "PASS") {
    throw new Error("[ControlPlane] completed job missing PASS F07 verdict");
  }
  const outputPath = String(job.outputPath || localRenderIntent?.output_path || "").trim();
  if (!outputPath) throw new Error("[ControlPlane] completed job missing local outputPath");

  const durationSeconds = Number(job.durationSeconds || renderIntent.durationSeconds || 0);
  const byteLength = Number(job.byteLength || 0);
  const totalTimeMs = Math.max(1, Date.now() - startedAtMs);
  const nowIso = new Date().toISOString();
  const receiptData = telemetry.f07_receipt || {};
  const verifierId = String(receiptData.key_id || "shortforge-verify");
  const width = renderIntent.resolution?.width || 1080;
  const height = renderIntent.resolution?.height || 1920;
  const fps = renderIntent.fps || 30;

  const artifact: RenderArtifact = {
    artifactId: `cp_${renderIntent.jobId}_${sha256.slice(0, 12)}`,
    jobId: renderIntent.jobId,
    missionId: renderIntent.missionId,
    location: { kind: "LOCAL", path: outputPath },
    sha256,
    mimeType: "video/mp4",
    byteLength,
    duration: durationSeconds,
    width,
    height,
    fps,
    videoCodec: "h264",
    audioCodec: "aac",
    pixelFormat: "yuv420p",
    audioSampleRate: 48000,
    audioChannels: 2,
    syncDriftMs: Number(telemetry.av_drift_ms || 0),
    producedAt: nowIso,
    compiler: "FFMPEG",
    compilerVersion: "sf-go",
    provider: "DISTRIBUTED",
    executionClass: "PRODUCTION",
  };

  const receipt: ExecutionReceipt = {
    receiptId: `sf_verify_${renderIntent.jobId}_${sha256.slice(0, 12)}`,
    executionId,
    jobId: renderIntent.jobId,
    factoryExecutionId: `factory_render_${renderIntent.intentId}`,
    providerId: "shortforge-server",
    providerType: "LOCAL",
    executionModel: "LOCAL_PROCESS",
    status: "COMPLETED",
    exitCode: 0,
    outputArtifacts: [
      {
        artifactId: artifact.artifactId,
        role: "output_mp4",
        sha256,
        byteLength,
        mimeType: "video/mp4",
        uri: outputPath,
        metadata: {
          f07_receipt: receiptData,
          merkle_cache_hits: telemetry.merkle_cache_hits,
          dirty_shards: telemetry.dirty_shards,
          active_workers: telemetry.active_workers,
        },
      },
    ],
    metrics: {
      startupTimeMs: 0,
      executionTimeMs: totalTimeMs,
      transferTimeMs: 0,
      totalTimeMs,
    },
    sha256Proof: sha256,
    verifiedAt: nowIso,
    rawReceipt: {
      controlPlane: {
        jobId: job.jobId,
        status: job.status,
        telemetry,
      },
      validation: {
        duration_seconds: durationSeconds,
        width,
        height,
        fps,
        codec: "h264",
        audio_codec: "aac",
      },
    },
    artifactVerification: {
      status: "PASS",
      verifierId,
      verifiedAt: nowIso,
      artifactPath: outputPath,
      sha256,
      byteLength,
      container: "mp4",
      videoCodec: "h264",
      audioCodec: "aac",
      width,
      height,
      fps,
      durationSeconds,
      decodeSmoke: "PASS",
      checks: ["shortforge-verify", "ed25519-receipt", "f07-pass"],
    },
  };

  return {
    success: true,
    jobId: renderIntent.jobId,
    artifact,
    videoUrl: outputPath,
    renderDurationSeconds: totalTimeMs / 1000,
    providerUsed: "DISTRIBUTED",
    compilerUsed: "FFMPEG",
    receipt,
    failovers: [],
    loopReceipt: {
      floorId: "floor06_rendering",
      loopType: "DETERMINISTIC_OPERATIONAL",
      loopId: `f06-cp-${renderIntent.jobId}-${Date.now().toString(36)}`,
      termination: "COMPLETED",
      iterations: 1,
      startedAt: new Date(startedAtMs).toISOString(),
      completedAt: nowIso,
      verified: true,
      evidenceRefs: [sha256, receipt.receiptId, String(receiptData.content_sha256 || sha256)],
      proofSource: "PHYSICAL_VERIFIER",
    },
    message: `shortforge-server rendered ${renderIntent.jobId} and passed fail-closed F07 verification (${sha256}).`,
  };
}
