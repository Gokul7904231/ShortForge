/**
 * RenderManifestV1 — Strict wire contract shared between ControlPlaneRenderBridge
 * and shortforge-server POST /api/v1/render (Audit Gap #03).
 */

import { z } from "zod";

export class RenderManifestValidationError extends Error {
  readonly code = "MANIFEST_SCHEMA_REJECTED" as const;
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`MANIFEST_SCHEMA_REJECTED: ${issues.join("; ")}`);
    this.name = "RenderManifestValidationError";
    this.issues = issues;
  }
}

export const RenderAudioTrackV1Schema = z
  .object({
    track_id: z.string().optional(),
    audio_path: z.string().optional(),
    audio_url: z.string().optional(),
    start_seconds: z.number().optional(),
    source_in_seconds: z.number().optional(),
    duration_seconds: z.number().optional(),
    volume: z.number().optional(),
  })
  .strict();

export const RenderSceneV1Schema = z
  .object({
    scene_id: z.string().optional(),
    sceneId: z.string().optional(),
    narration_text: z.string().optional(),
    text: z.string().optional(),
    duration_seconds: z.number().optional(),
    durationSeconds: z.number().optional(),
    audio_track: RenderAudioTrackV1Schema.optional(),
    audio_tracks: z.array(RenderAudioTrackV1Schema).optional(),
    audio_path: z.string().optional(),
    audio_url: z.string().optional(),
    imageUrl: z.string().optional(),
    overlayUrl: z.string().optional(),
    captionsAssUrl: z.string().optional(),
    // Go decodes these as json.RawMessage (render.go RenderScene), so any JSON is accepted.
    background: z.unknown().optional(),
    shots: z.unknown().optional(),
  })
  .strict();

const RenderScenesV1Schema = z.array(RenderSceneV1Schema).min(1).max(64);

export const RenderManifestV1Schema = z
  .object({
    schemaVersion: z.literal("1.0"),
    jobId: z.string().min(1).max(200),
    manifestVersion: z.string().optional(),
    scenes: RenderScenesV1Schema,
    localRenderIntent: z
      .object({
        project_id: z.string().optional(),
        title: z.string().optional(),
        output_path: z.string().optional(),
        scenes: z.array(RenderSceneV1Schema).max(64).optional(),
        output: z
          .object({
            width: z.number().int(),
            height: z.number().int(),
            fps: z.number().int(),
          })
          .strict()
          .optional(),
        metadata: z.unknown().optional(),
      })
      .strict()
      .optional(),
    audio: z
      .object({
        path: z.string().optional(),
        url: z.string().optional(),
        sha256: z.string().optional(),
        durationSeconds: z.number().optional(),
      })
      .strict()
      .optional(),
    audioPath: z.string().optional(),
    audioUrl: z.string().optional(),
    consumedAudioPath: z.string().optional(),
    consumedAudioUrl: z.string().optional(),
    consumedAudioSha256: z.string().optional(),
    timingLedger: z.unknown().optional(),
    durationSeconds: z.number().nonnegative().max(600).optional(),
    resolution: z
      .object({
        width: z.number().int(),
        height: z.number().int(),
      })
      .strict()
      .optional(),
    fps: z.number().int().optional(),
    renderIntent: z.unknown().optional(),
  })
  .strict();

export type RenderManifestV1 = z.infer<typeof RenderManifestV1Schema>;

export function validateRenderManifestV1(payload: unknown): RenderManifestV1 {
  const parsed = RenderManifestV1Schema.safeParse(payload);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (i) => `${i.path.join(".") || "<root>"}: ${i.message}`,
    );
    throw new RenderManifestValidationError(issues);
  }
  return parsed.data;
}
