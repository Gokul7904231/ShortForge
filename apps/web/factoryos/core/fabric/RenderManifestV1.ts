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
    scene_id: z.string().min(1),
    narration_text: z.string().optional(),
    duration_seconds: z.number().nonnegative().optional(),
    audio_track: RenderAudioTrackV1Schema.optional(),
    audio_tracks: z.array(RenderAudioTrackV1Schema).optional(),
    audio_path: z.string().optional(),
    audio_url: z.string().optional(),
    imageUrl: z.string().optional(),
    overlayUrl: z.string().optional(),
    captionsAssUrl: z.string().optional(),
    background: z.unknown().optional(),
    shots: z
      .array(
        z
          .object({
            id: z.string().optional(),
            recipe_id: z.string().optional(),
            props: z.record(z.string(), z.unknown()).optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export const RenderManifestV1Schema = z
  .object({
    schemaVersion: z.literal("1.0"),
    jobId: z.string().min(1),
    manifestVersion: z.string().optional(),
    scenes: z.array(RenderSceneV1Schema).min(1),
    localRenderIntent: z
      .object({
        project_id: z.string().optional(),
        title: z.string().optional(),
        output_path: z.string().optional(),
        scenes: z.array(RenderSceneV1Schema),
        output: z
          .object({
            width: z.number().int().positive(),
            height: z.number().int().positive(),
            fps: z.number().int().positive(),
          })
          .strict()
          .optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      })
      .strict()
      .optional(),
    audio: z
      .object({
        path: z.string().optional(),
        url: z.string().optional(),
        sha256: z.string().optional(),
        durationSeconds: z.number().nonnegative().optional(),
      })
      .strict()
      .optional(),
    consumedAudioPath: z.string().optional(),
    consumedAudioUrl: z.string().optional(),
    consumedAudioSha256: z.string().optional(),
    timingLedger: z.unknown().optional(),
    durationSeconds: z.number().positive().optional(),
    resolution: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      })
      .strict()
      .optional(),
    fps: z.number().int().positive().optional(),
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
