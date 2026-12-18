/**
 * FactoryOS Floor 06 — Canonical Render Fabric
 *
 * Single production rendering entry point:
 *   RenderIntent -> compiler planning -> ComputeGateway -> ComputeRouter -> provider -> artifact receipt
 *
 * Compiler selection lives here.
 * Physical execution/provider selection lives in the distributed Compute Fabric.
 * Worker lifecycle, leases, fencing, reconciliation, and CAS remain in core/fabric + core/compute.
 */

import * as path from "node:path";
import { createHash } from "node:crypto";
import type {
  RenderIntent,
  RenderArtifact,
} from "../contracts/RenderIntentContracts";
import { ComputeGateway } from "../compute/gateway/ComputeGateway";
import type {
  ComputeJob,
  ExecutionReceipt,
  ProviderType,
} from "../compute/contracts/ComputeContracts";
import { LocalRenderAdapter, type LocalRenderIntent, type PreviewReceipt } from "../render/LocalRenderAdapter";
import type { FloorClosedLoopReceipt } from "../governance/FloorClosedLoop";
import type {
  TreasuryBudgetEnvelope,
  TreasuryEconomicPermit,
  TreasuryPriority,
} from "../treasury/TreasuryContracts";
import type { TreasuryService } from "../treasury/TreasuryService";

export interface RenderCompilationResult {
  readonly success: boolean;
  readonly compilerUsed: "FFMPEG" | "HYPERFRAMES";
  readonly commandOrPayload: Record<string, unknown>;
  readonly estimatedRenderSeconds: number;
}

export interface RenderTreasuryContext {
  readonly service: TreasuryService;
  readonly accountId: string;
  readonly overseerCommandId: string;
  readonly budgetEnvelope: TreasuryBudgetEnvelope;
  readonly scopeDigest: string;
  readonly priority?: TreasuryPriority;
  readonly idempotencyKey?: string;
  /**
   * Disambiguates retries of the same render. Without it a reservation released
   * by a failed attempt finalizes the command id, and every later attempt is
   * rejected with "idempotency key is already finalized".
   */
  readonly attemptKey?: string;
}

export interface RenderPreviewResult {
  readonly preview: PreviewReceipt;
  readonly renderIntent: RenderIntent;
}

export interface RenderExecutionResult {
  readonly success: boolean;
  readonly jobId: string;
  readonly artifact?: RenderArtifact;
  readonly videoUrl?: string;
  readonly renderDurationSeconds: number;
  readonly providerUsed: "DISTRIBUTED";
  readonly compilerUsed: "FFMPEG" | "HYPERFRAMES";
  readonly receipt: ExecutionReceipt;
  readonly failovers: readonly string[];
  readonly loopReceipt: FloorClosedLoopReceipt;
  readonly treasuryReservationId?: string;
  readonly message?: string;
}

export interface IRenderCompiler {
  readonly id: "FFMPEG" | "HYPERFRAMES";
  readonly status: "PRODUCTION_READY" | "PROTOTYPE";
  readonly executionClass: "PRODUCTION" | "UNVERIFIED";
  readonly isProductionRoutable: boolean;
  compile(intent: RenderIntent): Promise<RenderCompilationResult>;
}

export class FFmpegRenderCompiler implements IRenderCompiler {
  readonly id = "FFMPEG" as const;
  readonly status = "PRODUCTION_READY" as const;
  readonly executionClass = "PRODUCTION" as const;
  readonly isProductionRoutable = true;

  async compile(intent: RenderIntent): Promise<RenderCompilationResult> {
    return {
      success: true,
      compilerUsed: "FFMPEG",
      commandOrPayload: {
        duration: intent.durationSeconds,
        fps: intent.fps,
        resolution: intent.resolution,
        audioTracks: intent.tracks.audioTracks.length,
        visualAssets: intent.tracks.visualAssets.length,
      },
      estimatedRenderSeconds: Math.max(2, Math.round(intent.durationSeconds * 0.3)),
    };
  }
}

export class HyperFramesRenderCompiler implements IRenderCompiler {
  readonly id = "HYPERFRAMES" as const;
  readonly status = "PROTOTYPE" as const;
  readonly executionClass = "UNVERIFIED" as const;
  readonly isProductionRoutable = false;

  async compile(intent: RenderIntent): Promise<RenderCompilationResult> {
    return {
      success: true,
      compilerUsed: "HYPERFRAMES",
      commandOrPayload: {
        viewBox: `0 0 ${intent.resolution.width} ${intent.resolution.height}`,
        cues: intent.tracks.captions.map((cue) => ({
          text: cue.text,
          startMs: cue.startMs,
          endMs: cue.endMs,
          animation: cue.style?.animation || "POP",
        })),
        timelineDuration: intent.durationSeconds,
        prototypeNotice:
          "HyperFrames is prototype-only and cannot be physically executed through the production Render Fabric.",
      },
      estimatedRenderSeconds: Math.max(2, Math.round(intent.durationSeconds * 0.3)),
    };
  }
}

export interface RenderFabricExecutionOptions {
  readonly localRenderIntent?: LocalRenderIntent;
  readonly preferredProviderType?: ProviderType;
  readonly outputDir?: string;
  readonly treasury?: RenderTreasuryContext;
}

export const CANONICAL_V2_TEMPLATE_MAP: Record<string, string> = {
  quiz: "quiz.universal.cinematic.v2",
  quiz_shorts: "quiz.universal.cinematic.v2",
  facts: "facts.editorial.v2",
  facts_shorts: "facts.editorial.v2",
  history: "history.editorial.v2",
  history_shorts: "history.editorial.v2",
  "guess-flag": "guess_flag.interactive.v2",
  guess_flag: "guess_flag.interactive.v2",
  guess_flag_shorts: "guess_flag.interactive.v2",
  psychology: "psychology.editorial.v2",
  psychology_shorts: "psychology.editorial.v2",
  "why-you-do-this": "psychology.editorial.v2",
  coding: "coding.explainer.v2",
  code: "coding.explainer.v2",
  "coding-tech": "coding.explainer.v2",
  coding_shorts: "coding.explainer.v2",
  "guess-logo": "guess_logo.interactive.v2",
  guess_logo: "guess_logo.interactive.v2",
  guess_logo_shorts: "guess_logo.interactive.v2",
};

export const CANONICAL_BRAND_LOGO_PATH = "assets/branding/shortforge-watermark.png";

export function resolveCanonicalV2Template(
  compositionTypeOrEngine: string,
): { templateId: string; backend: "html_chromium"; brandLogoPath: string } | undefined {
  const key = String(compositionTypeOrEngine || "").trim().toLowerCase();
  const templateId = CANONICAL_V2_TEMPLATE_MAP[key];
  if (!templateId) return undefined;
  return {
    templateId,
    backend: "html_chromium",
    brandLogoPath: CANONICAL_BRAND_LOGO_PATH,
  };
}

export class RenderFabric {
  private readonly compilers = new Map<string, IRenderCompiler>();
  private readonly computeGateway: ComputeGateway;

  constructor() {
    this.compilers.set("FFMPEG", new FFmpegRenderCompiler());
    this.compilers.set("HYPERFRAMES", new HyperFramesRenderCompiler());
    this.computeGateway = ComputeGateway.getInstance();
  }

  public async executePreview(
    intent: RenderIntent,
    outputPath: string,
    timestampSeconds = 0,
  ): Promise<RenderPreviewResult> {
    if (intent.sourceCompositionCanonicalJson && intent.sourceCompositionHashSha256) {
      const sourceHash = createHash("sha256")
        .update(intent.sourceCompositionCanonicalJson, "utf8")
        .digest("hex");
      if (sourceHash !== intent.sourceCompositionHashSha256) {
        throw new Error("[RenderFabric] Preview source composition hash mismatch");
      }
      if (!intent.sourceCompositionId || intent.sourceCompositionSchemaVersion !== "2.0.0") {
        throw new Error("[RenderFabric] Invalid preview CompositionIR provenance metadata");
      }
    }
    const localIntent = this.normalizeLocalRenderIntent(intent, undefined);
    const preview = await LocalRenderAdapter.getInstance().preview(
      localIntent,
      outputPath,
      timestampSeconds,
    );
    return { preview, renderIntent: intent };
  }

  public getCompiler(id: string): IRenderCompiler | undefined {
    return this.compilers.get(id);
  }

  public getComputeRouter() {
    return this.computeGateway.getRouter();
  }

  public planCompiler(
    intent: RenderIntent,
    allowPrototypes = false
  ): IRenderCompiler {
    if (
      intent.preferredCompiler === "HYPERFRAMES" ||
      intent.compositionType === "KINETIC_TEXT"
    ) {
      if (!allowPrototypes) {
        return this.compilers.get("FFMPEG")!;
      }
      return this.compilers.get("HYPERFRAMES")!;
    }

    return this.compilers.get("FFMPEG")!;
  }

  /**
   * The only F06 physical-render entry point.
   *
   * RenderFabric never directly spawns FFmpeg or calls a provider endpoint.
   * It creates a ComputeJob and delegates to ComputeRouter.
   */
  public async executeRender(
    intent: RenderIntent,
    options: RenderFabricExecutionOptions = {}
  ): Promise<RenderExecutionResult> {
    if (intent.sourceCompositionCanonicalJson && intent.sourceCompositionHashSha256) {
      const sourceHash = createHash("sha256")
        .update(intent.sourceCompositionCanonicalJson, "utf8")
        .digest("hex");
      if (sourceHash !== intent.sourceCompositionHashSha256) {
        throw new Error(
          "[RenderFabric] RenderIntent source composition hash does not match canonical composition payload",
        );
      }
      if (!intent.sourceCompositionId || intent.sourceCompositionSchemaVersion !== "2.0.0") {
        throw new Error("[RenderFabric] Invalid source CompositionIR provenance metadata");
      }
    }

    const compiler = this.planCompiler(intent);

    if (!compiler.isProductionRoutable) {
      throw new Error(
        `[RenderFabric] Compiler ${compiler.id} is not production-routable.`
      );
    }

    const compilation = await compiler.compile(intent);
    if (!compilation.success) {
      throw new Error(
        `[RenderFabric] Compiler ${compiler.id} failed to produce a render plan.`
      );
    }

    const localRenderIntent =
      options.localRenderIntent ||
      this.normalizeLocalRenderIntent(
        intent,
        options.outputDir
          ? path.join(options.outputDir, `${intent.jobId}.mp4`)
          : undefined
      );

    // Upload local narration WAVs to S3 CAS presigned https:// URLs for remote InstaBox workers
    const { S3CasDriver, loadS3CasConfig } = await import("../compute/cas/S3CasDriver");
    let casConfigAvailable = false;
    try {
      loadS3CasConfig();
      casConfigAvailable = true;
    } catch {
      casConfigAvailable = false;
    }
    if (casConfigAvailable) {
      const fsSync = await import("node:fs");
      const cryptoMod = await import("node:crypto");
      const casDriver = new S3CasDriver();
      const uploadedAudioCache = new Map<string, string>();
      const resolveRemoteAudioUrl = async (src: string | undefined): Promise<string | undefined> => {
        if (!src || src.startsWith("http://") || src.startsWith("https://")) return src;
        if (uploadedAudioCache.has(src)) return uploadedAudioCache.get(src)!;
        if (!fsSync.existsSync(src)) return src;
        const buf = fsSync.readFileSync(src);
        const sha = cryptoMod.createHash("sha256").update(buf).digest("hex");
        const casUri = await casDriver.putFile(src, sha, ".wav", "audio/wav");
        const { key } = casDriver.parseUri(casUri);
        const presigned = casDriver.getPresignedUrl("GET", key, 3600);
        uploadedAudioCache.set(src, presigned);
        return presigned;
      };
      for (const scene of localRenderIntent.scenes) {
        if (scene.audio_track?.audio_path) {
          scene.audio_track.audio_path = (await resolveRemoteAudioUrl(scene.audio_track.audio_path)) || scene.audio_track.audio_path;
        }
        if (Array.isArray(scene.audio_tracks)) {
          for (const t of scene.audio_tracks) {
            if (t?.audio_path) {
              t.audio_path = (await resolveRemoteAudioUrl(t.audio_path)) || t.audio_path;
            }
          }
        }
      }
      if (Array.isArray(localRenderIntent.metadata?.audioTracks)) {
        for (const t of localRenderIntent.metadata.audioTracks) {
          if (t?.audio_path) {
            t.audio_path = (await resolveRemoteAudioUrl(t.audio_path)) || t.audio_path;
          }
        }
      }
    }

    const v2Routing = resolveCanonicalV2Template(intent.compositionType);
    if (v2Routing?.backend === "html_chromium") {
      for (const scene of localRenderIntent.scenes) {
        const bgVal = scene.background?.value;
        const shotSrcs = (scene.shots || [])
          .map((sh) => sh.props?.background_image || sh.props?.image_path || sh.props?.source)
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
        const candidates = [...(typeof bgVal === "string" && bgVal.trim() ? [bgVal.trim()] : []), ...shotSrcs];
        const hasValidHttpsBg = candidates.some((u) => u.startsWith("https://") && !u.startsWith("/api/images/"));
        if (!hasValidHttpsBg) {
          throw new Error(
            `[RenderFabric] html_chromium pre-dispatch guard rejected scene '${scene.scene_id}': missing reachable https:// background image URL (found: ${JSON.stringify(candidates)}).`,
          );
        }
      }
    }

    const computeJob: ComputeJob = {
      jobId: intent.jobId,
      factoryExecutionId: `factory_render_${intent.intentId}`,
      missionId: intent.missionId,
      workloadType: "RENDER",
      manifest: {
        platform: (intent as any).platform || "youtube_shorts",
        renderIntent: intent,
        localRenderIntent,
        compilerPlan: compilation.commandOrPayload,
        ...(v2Routing
          ? {
              backend: v2Routing.backend,
              template_id: v2Routing.templateId,
              brand_logo_path: v2Routing.brandLogoPath,
            }
          : {}),
      },
      inputArtifacts: {
        bundleId: `bundle_${intent.intentId}`,
        artifacts: [],
        createdTimestamp: Date.now(),
      },
      requirements: {
        workloadType: "RENDER",
        gpuRequired: intent.constraints.hardwareAccel === true,
        estimatedDurationSeconds: intent.durationSeconds,
        networkAccessRequired: false,
        diskSpaceMb: 1024,
        ...(v2Routing ? { chromiumRequired: true } : {}),
      },
      priority: "HIGH",
      timeoutMs: Math.max(60000, Math.ceil(intent.durationSeconds * 5000)),
      createdAt: intent.createdAt,
    };

    const startedAt = Date.now();
    let treasuryReservationId: string | undefined;
    let treasuryPermit: TreasuryEconomicPermit | undefined;

    if (process.env.NODE_ENV === "production" && !options.treasury) {
      throw new Error(
        "[RenderFabric] Production F06 rendering requires Treasury economic admission",
      );
    }

    if (options.treasury) {
      if (!intent.overseerCommandId) {
        throw new Error("[RenderFabric] Treasury-gated render requires RenderIntent.overseerCommandId");
      }
      if (intent.overseerCommandId !== options.treasury.overseerCommandId) {
        throw new Error("[RenderFabric] Treasury command identity does not match RenderIntent.overseerCommandId");
      }

      const attemptSuffix = options.treasury.attemptKey
        ? `:${options.treasury.attemptKey}`
        : "";
      const reservation = await options.treasury.service.reserve({
        commandId: `treasury_render_${intent.jobId}${attemptSuffix}`,
        overseerCommandId: options.treasury.overseerCommandId,
        issuer: { authority: "OVERSEER", issuerId: options.treasury.overseerCommandId },
        accountId: options.treasury.accountId,
        missionId: intent.missionId,
        runId: options.treasury.overseerCommandId,
        floorId: "floor06_rendering",
        taskId: intent.jobId,
        attemptId: intent.jobId,
        purpose: "F06 physical render execution",
        resourceRequest: [{
          kind: "COMPUTE",
          workloadType: "RENDER",
          requiresGpu: intent.constraints.hardwareAccel === true,
          scarcityUnits: options.treasury.budgetEnvelope.maxCapacityUnits ?? 0,
          verificationRequired: true,
        }],
        budgetEnvelope: options.treasury.budgetEnvelope,
        priority: options.treasury.priority ?? "HIGH",
        expiresAt: new Date(
          Date.now() + Math.max(60_000, options.treasury.budgetEnvelope.maxDurationMs ?? computeJob.timeoutMs),
        ).toISOString(),
        idempotencyKey:
          options.treasury.idempotencyKey ??
          `render:${intent.missionId}:${intent.jobId}${attemptSuffix}`,
        scopeDigest: options.treasury.scopeDigest,
      });
      treasuryReservationId = reservation.reservation.reservationId;
      treasuryPermit = reservation.permit;
    }

    let receipt: ExecutionReceipt;
    let failovers: string[];
    try {
      const result = await this.computeGateway.submitJob(
        computeJob,
        (message) => console.debug(`[RenderFabric] ${message}`),
        options.preferredProviderType,
        treasuryPermit,
      );
      receipt = result.receipt;
      failovers = result.failovers;
    } catch (error) {
      if (treasuryReservationId && options.treasury) {
        await options.treasury.service.release(treasuryReservationId, "COMPUTE_DISPATCH_FAILED").catch(() => {});
      }
      throw error;
    }

    if (receipt.status !== "COMPLETED") {
      if (treasuryReservationId && options.treasury) {
        await options.treasury.service.release(treasuryReservationId, "COMPUTE_EXECUTION_INCOMPLETE").catch(() => {});
      }
      throw new Error(
        `[RenderFabric] ComputeRouter did not complete the render: ${receipt.failureReason || receipt.status}`
      );
    }

    const f06RenderMs = Date.now() - startedAt;
    console.log(
      "[RenderFabric] F06 render telemetry",
      JSON.stringify({
        jobId: intent.jobId,
        missionId: intent.missionId,
        providerType: receipt.providerType,
        f06_render_ms: f06RenderMs,
        failovers: failovers.length,
      }),
    );

    const artifactRef = receipt.outputArtifacts[0];
    if (!artifactRef?.sha256 || !artifactRef.uri) {
      if (treasuryReservationId && options.treasury) {
        await options.treasury.service.release(
          treasuryReservationId,
          "COMPLETED_WITHOUT_PHYSICAL_ARTIFACT",
        ).catch(() => {});
      }
      throw new Error(
        "[RenderFabric] Provider returned COMPLETED without a physical artifact receipt."
      );
    }

    const raw = receipt.rawReceipt || {};
    const validation = raw.validation || {};

    const artifact: RenderArtifact = {
      artifactId: artifactRef.artifactId,
      jobId: intent.jobId,
      missionId: intent.missionId,
      location: artifactRef.uri.startsWith("http://") || artifactRef.uri.startsWith("https://")
        ? { kind: "REMOTE", uri: artifactRef.uri, provider: receipt.providerType }
        : { kind: "LOCAL", path: artifactRef.uri },
      sha256: artifactRef.sha256,
      mimeType: artifactRef.mimeType === "video/webm" ? "video/webm" : "video/mp4",
      byteLength: artifactRef.byteLength,
      duration: Number(
        validation.duration_seconds || raw.duration_seconds || intent.durationSeconds
      ),
      width: Number(validation.width || raw.width || intent.resolution.width),
      height: Number(validation.height || raw.height || intent.resolution.height),
      fps: Number(validation.fps || raw.fps || intent.fps),
      videoCodec: String(validation.codec || raw.video_codec || "h264"),
      audioCodec: raw.audio_codec ? String(raw.audio_codec) : "aac",
      producedAt: new Date().toISOString(),
      compiler: compiler.id,
      compilerVersion: String(raw.renderer_version || "distributed"),
      provider: "DISTRIBUTED",
      executionClass: "PRODUCTION",
    };

    return {
      success: true,
      jobId: intent.jobId,
      artifact,
      videoUrl: artifactRef.uri,
      renderDurationSeconds: receipt.metrics.totalTimeMs
        ? receipt.metrics.totalTimeMs / 1000
        : (Date.now() - startedAt) / 1000,
      providerUsed: "DISTRIBUTED",
      compilerUsed: compiler.id,
      receipt,
      failovers: Object.freeze([...failovers]),
      treasuryReservationId,
      loopReceipt: {
        floorId: "floor06_rendering",
        loopType: "DETERMINISTIC_OPERATIONAL",
        loopId: "f06-render-" + intent.jobId + "-" + Date.now().toString(36),
        termination: "COMPLETED",
        iterations: failovers.length + 1,
        startedAt: new Date(startedAt).toISOString(),
        completedAt: new Date().toISOString(),
        verified: receipt.status === "COMPLETED" && Boolean(artifactRef.sha256),
        evidenceRefs: [
          artifactRef.sha256,
          receipt.receiptId,
          ...(receipt.admissionRecord?.admissionId ? [receipt.admissionRecord.admissionId] : []),
        ],
        proofSource: "PHYSICAL_VERIFIER",
      },
      message: `ComputeRouter routed ${intent.jobId} through ${receipt.providerId} and returned verified artifact ${artifactRef.sha256}.`,
    };
  }

  private normalizeLocalRenderIntent(
    intent: RenderIntent,
    explicitOutputPath?: string
  ): LocalRenderIntent {
    const captionText = intent.tracks.captions
      .map((cue) => cue.text.trim())
      .filter(Boolean)
      .join(" ");

    const primaryAudio =
      intent.tracks.audioTracks.find((track) => track.type === "VOICE") ??
      intent.tracks.audioTracks[0];

    const audioTracks = intent.tracks.audioTracks.map((track) => ({
      track_id: track.id,
      audio_path: track.src,
      start_seconds: track.startSeconds,
      duration_seconds: track.durationSeconds,
      volume: track.volume,
      is_narration: track.type === "VOICE",
      source_in_seconds: track.sourceInSeconds ?? 0,
      source_duration_seconds: track.sourceDurationSeconds,
      playback_rate: track.playbackRate ?? 1,
      fade_in_seconds: track.fadeInSeconds ?? 0,
      fade_out_seconds: track.fadeOutSeconds ?? 0,
    }));

    const shots = intent.tracks.visualAssets.map((asset) => ({
      id: `shot_${asset.id}`,
      recipe_id: asset.type === "IMAGE" ? "RENDER_ASSET" : "RENDER_ASSET",
      start_seconds: asset.startSeconds,
      duration_seconds: asset.durationSeconds,
      source_in_seconds: asset.sourceInSeconds,
      source_duration_seconds: asset.sourceDurationSeconds,
      playback_rate: asset.playbackRate ?? 1,
      props: {
        source: asset.src,
        image_path: asset.src,
        background_image: asset.src,
        assetType: asset.type,
        zIndex: asset.zIndex,
        transform: asset.transform,
        animations: asset.animations,
        effects: asset.effects,
        masks: asset.masks,
        transitionIn: asset.transitionIn,
        transitionOut: asset.transitionOut,
      },
      motion: asset.animations?.length ? { animated: true } : {},
      assets: [],
    }));

    const v2Routing = resolveCanonicalV2Template(intent.compositionType);
    const scenes: LocalRenderIntent["scenes"] = [{
      scene_id: `scene_${intent.intentId}`,
      template_id: v2Routing ? v2Routing.templateId : `render.${intent.compositionType.toLowerCase()}.v2`,
      narration_text: captionText || intent.compositionType,
      duration_seconds: intent.durationSeconds,
      captions: intent.tracks.captions.map((cue) => ({
        text: cue.text,
        start_seconds: cue.startMs / 1000,
        duration_seconds: Math.max(0.001, (cue.endMs - cue.startMs) / 1000),
        words: [],
        style: cue.style?.animation || "NONE",
      })),
      audio_track: primaryAudio
        ? {
            track_id: primaryAudio.id,
            audio_path: primaryAudio.src,
            start_seconds: primaryAudio.startSeconds,
            duration_seconds: primaryAudio.durationSeconds,
            volume: primaryAudio.volume,
          }
        : undefined,
      audio_tracks: audioTracks,
      background: intent.background
        ? {
            kind: intent.background.kind,
            value: intent.background.value,
          }
        : intent.tracks.visualAssets[0]?.src
          ? {
              kind: "image",
              value: intent.tracks.visualAssets[0].src,
            }
          : undefined,
      shots,
    }];

    return {
      project_id: intent.missionId || intent.intentId,
      title: `ShortForge ${intent.compositionType}`,
      output_path:
        explicitOutputPath ||
        path.join(process.cwd(), "data", "renders", `${intent.jobId}.mp4`),
      scenes,
      output: {
        width: intent.resolution.width,
        height: intent.resolution.height,
        fps: intent.fps,
        video_codec: "h264",
        audio_codec: "aac",
      },
      safe_area: {
        top: 160,
        bottom: 320,
        left: 60,
        right: 120,
      },
      metadata: {
        intentId: intent.intentId,
        compositionType: intent.compositionType,
        ...(v2Routing
          ? {
              backend: v2Routing.backend,
              template_id: v2Routing.templateId,
              brand_logo_path: v2Routing.brandLogoPath,
            }
          : {}),
        captions: intent.tracks.captions,
        audioTracks,
        sourceComposition: intent.sourceCompositionCanonicalJson
          ? {
              compositionId: intent.sourceCompositionId,
              schemaVersion: intent.sourceCompositionSchemaVersion,
              hashSha256: intent.sourceCompositionHashSha256,
              canonicalJson: intent.sourceCompositionCanonicalJson,
            }
          : undefined,
      },
    };
  }
}
