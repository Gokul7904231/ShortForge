/**
 * ShortForge / FactoryOS — Wave 8 Task Profile & Routing Contract
 *
 * A TaskProfile is the single typed input to adaptive routing. It separates
 * HARD constraints (never violated, never scored) from SOFT preferences
 * (optimisation targets). A soft preference can never override a hard
 * constraint.
 *
 * Authority: this contract describes intent only. It never selects a model,
 * never authorises spend and never accepts production output. Selection lives
 * in AdaptiveRouteEngine, money in Treasury, orchestration in TaskDAG,
 * acceptance in F07.
 */

import { z } from "zod";
import type { ModelCapability } from "./ModelRoutingContracts";

export type TaskCategory =
  | "SCRIPT_GENERATION"
  | "SCRIPT_REVISION"
  | "RESEARCH_SYNTHESIS"
  | "FACTUAL_VERIFICATION"
  | "TEMPLATE_SELECTION"
  | "VISUAL_PROMPT_GENERATION"
  | "SCENE_ANALYSIS"
  | "METADATA_EXTRACTION"
  | "STRUCTURED_JSON_GENERATION"
  | "CODE_GENERATION"
  | "QUALITY_EVALUATION";

export type TaskComplexity = "SIMPLE" | "MODERATE" | "COMPLEX";
export type TaskCriticality = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type QualityTier = "BASELINE" | "STANDARD" | "HIGH" | "PREMIUM";
export type OutputFormat = "TEXT" | "JSON" | "MARKDOWN" | "STRUCTURED";
export type DataClassification = "PUBLIC" | "INTERNAL" | "CONFIDENTIAL" | "RESTRICTED";
export type ExecutionPattern = "SINGLE" | "CASCADE" | "CRITIQUE";
export type EffortProfile = "STANDARD" | "HIGH" | "MAX";

/**
 * Hard constraints. Violating any of these makes a candidate ineligible.
 * They are never expressed as score penalties.
 */
export interface HardConstraints {
  /** Data classification ceiling. RESTRICTED forbids any external provider. */
  readonly dataClassification: DataClassification;
  /** Explicit provider allowlist. Empty means "no provider is pre-approved". */
  readonly permittedProviders: readonly string[];
  /** Capabilities the model MUST support. */
  readonly requiredCapabilities: readonly ModelCapability[];
  /** Maximum spend for the whole task, in USD. */
  readonly maxCostUsd: number;
  /** Maximum total tokens (input + output) for the whole task. */
  readonly maxTotalTokens: number;
  /** Hard wall-clock deadline in milliseconds from task start. */
  readonly deadlineMs: number;
  /** Minimum quality tier the result must reach. */
  readonly requiredQualityTier: QualityTier;
  /** Structured output schema the result must satisfy. */
  readonly requiredOutputSchema?: string;
  /** Whether external (non-local) providers are allowed at all. */
  readonly allowExternalProviders: boolean;
}

/**
 * Soft preferences. These only influence ranking between candidates that
 * already satisfy every hard constraint.
 */
export interface SoftPreferences {
  /** Prefer local inference when a local candidate is equally eligible. */
  readonly preferLocal: boolean;
  /** Preferred providers, in descending preference order. */
  readonly preferredProviders: readonly string[];
  /** Preferred models, in descending preference order. */
  readonly preferredModels: readonly string[];
  /** Soft latency target; exceeding it is a penalty, not a rejection. */
  readonly targetLatencyMs?: number;
  /** Soft cost target; exceeding it is a penalty, not a rejection. */
  readonly targetCostUsd?: number;
  /** Minimum historical task-quality score (0..100) to prefer. */
  readonly preferredQualityScore?: number;
}

export interface EscalationPolicy {
  /** Maximum escalation stages after the initial attempt. */
  readonly maxStages: number;
  /** Maximum total model attempts across all stages. */
  readonly maxAttempts: number;
  /** Reasons that permit escalation. Empty means "never escalate". */
  readonly allowedReasons: readonly EscalationReason[];
}

export type EscalationReason =
  | "INVALID_STRUCTURED_OUTPUT"
  | "MISSING_MANDATORY_FIELD"
  | "INSUFFICIENT_CAPABILITY"
  | "FACTUAL_VERIFICATION_FAILURE"
  | "CONSTRAINT_VIOLATION"
  | "QUALITY_THRESHOLD_FAILURE"
  | "FIRST_MODEL_UNAVAILABLE"
  | "RECOVERABLE_PROVIDER_ERROR";

export interface ReviewerPolicy {
  /** Maximum reviewers for CRITIQUE. */
  readonly maxReviewers: number;
  /** Per-reviewer timeout in milliseconds. */
  readonly reviewerTimeoutMs: number;
  /** Reviewer focus areas. Reviewers are independent and never see each other's output. */
  readonly focusAreas: readonly string[];
}

export interface RetryPolicy {
  readonly maxRetries: number;
  /** Multiplier applied to the retry backoff base. */
  readonly backoffMultiplier: number;
}

export interface TaskProfile {
  readonly taskId: string;
  readonly category: TaskCategory;
  readonly complexity: TaskComplexity;
  readonly criticality: TaskCriticality;
  readonly effort: EffortProfile;
  readonly outputFormat: OutputFormat;
  readonly hard: HardConstraints;
  readonly soft: SoftPreferences;
  /** Patterns the task is allowed to use. Empty means "engine default only". */
  readonly patternEligibility: readonly ExecutionPattern[];
  readonly escalation: EscalationPolicy;
  readonly reviewers: ReviewerPolicy;
  readonly allowParallelExecution: boolean;
  readonly requiresHumanApproval: boolean;
  readonly retry: RetryPolicy;
  /** Minimum context window the model must support, in tokens. */
  readonly minContextTokens: number;
  /** Maximum output tokens a single attempt may request. */
  readonly maxOutputTokens: number;
}

const classificationSchema = z.enum([
  "PUBLIC",
  "INTERNAL",
  "CONFIDENTIAL",
  "RESTRICTED",
]);

const hardSchema = z.object({
  dataClassification: classificationSchema.default("PUBLIC"),
  permittedProviders: z.array(z.string().min(1)).default([]),
  requiredCapabilities: z
    .array(
      z.enum([
        "TEXT_REASONING",
        "STRUCTURED_JSON",
        "FAST_CLASSIFICATION",
        "VISION_ANALYSIS",
        "AUDIO_TTS",
        "EMBEDDING",
        "RERANKING",
        "TOOL_CALLING",
      ]),
    )
    .default([]),
  maxCostUsd: z.number().finite().nonnegative().default(0.25),
  maxTotalTokens: z.number().int().positive().default(32_000),
  deadlineMs: z.number().int().positive().default(120_000),
  requiredQualityTier: z
    .enum(["BASELINE", "STANDARD", "HIGH", "PREMIUM"])
    .default("BASELINE"),
  requiredOutputSchema: z.string().min(1).optional(),
  allowExternalProviders: z.boolean().default(true),
});

const softSchema = z.object({
  preferLocal: z.boolean().default(false),
  preferredProviders: z.array(z.string().min(1)).default([]),
  preferredModels: z.array(z.string().min(1)).default([]),
  targetLatencyMs: z.number().finite().positive().optional(),
  targetCostUsd: z.number().finite().nonnegative().optional(),
  preferredQualityScore: z.number().finite().min(0).max(100).optional(),
});

const escalationSchema = z.object({
  maxStages: z.number().int().min(0).max(5).default(1),
  maxAttempts: z.number().int().min(1).max(10).default(2),
  allowedReasons: z
    .array(
      z.enum([
        "INVALID_STRUCTURED_OUTPUT",
        "MISSING_MANDATORY_FIELD",
        "INSUFFICIENT_CAPABILITY",
        "FACTUAL_VERIFICATION_FAILURE",
        "CONSTRAINT_VIOLATION",
        "QUALITY_THRESHOLD_FAILURE",
        "FIRST_MODEL_UNAVAILABLE",
        "RECOVERABLE_PROVIDER_ERROR",
      ]),
    )
    .default([]),
});

const reviewerSchema = z.object({
  maxReviewers: z.number().int().min(1).max(7).default(3),
  reviewerTimeoutMs: z.number().int().positive().default(30_000),
  focusAreas: z.array(z.string().min(1)).default([]),
});

const retrySchema = z.object({
  maxRetries: z.number().int().min(0).max(5).default(1),
  backoffMultiplier: z.number().finite().min(1).max(10).default(1),
});

export const taskProfileSchema = z.object({
  taskId: z.string().min(1),
  category: z
    .enum([
      "SCRIPT_GENERATION",
      "SCRIPT_REVISION",
      "RESEARCH_SYNTHESIS",
      "FACTUAL_VERIFICATION",
      "TEMPLATE_SELECTION",
      "VISUAL_PROMPT_GENERATION",
      "SCENE_ANALYSIS",
      "METADATA_EXTRACTION",
      "STRUCTURED_JSON_GENERATION",
      "CODE_GENERATION",
      "QUALITY_EVALUATION",
    ])
    .default("STRUCTURED_JSON_GENERATION"),
  complexity: z.enum(["SIMPLE", "MODERATE", "COMPLEX"]).default("MODERATE"),
  criticality: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
  effort: z.enum(["STANDARD", "HIGH", "MAX"]).default("STANDARD"),
  outputFormat: z
    .enum(["TEXT", "JSON", "MARKDOWN", "STRUCTURED"])
    .default("TEXT"),
  hard: hardSchema.default(hardSchema.parse({})),
  soft: softSchema.default(softSchema.parse({})),
  patternEligibility: z
    .array(z.enum(["SINGLE", "CASCADE", "CRITIQUE"]))
    .default([]),
  escalation: escalationSchema.default(escalationSchema.parse({})),
  reviewers: reviewerSchema.default(reviewerSchema.parse({})),
  allowParallelExecution: z.boolean().default(false),
  requiresHumanApproval: z.boolean().default(false),
  retry: retrySchema.default(retrySchema.parse({})),
  minContextTokens: z.number().int().positive().default(8_000),
  maxOutputTokens: z.number().int().positive().default(2_048),
});

export interface TaskProfileValidation {
  readonly valid: boolean;
  readonly profile?: TaskProfile;
  readonly errors: readonly string[];
}

/**
 * Validates and normalises a task profile. Invalid input fails closed: the
 * caller receives errors and no profile, never a partially-applied profile.
 */
export function validateTaskProfile(input: unknown): TaskProfileValidation {
  const parsed = taskProfileSchema.safeParse(input);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map(
        (issue) => `${issue.path.join(".") || "profile"}: ${issue.message}`,
      ),
    };
  }

  const profile = parsed.data as TaskProfile;

  // Cross-field invariants that a field-level schema cannot express.
  const errors: string[] = [];
  if (profile.hard.maxTotalTokens <= profile.maxOutputTokens) {
    errors.push(
      "hard.maxTotalTokens must exceed maxOutputTokens, otherwise no attempt can fit the budget",
    );
  }
  if (profile.hard.deadlineMs <= 0) {
    errors.push("hard.deadlineMs must be positive");
  }
  if (
    profile.patternEligibility.includes("CRITIQUE") &&
    !profile.allowParallelExecution
  ) {
    errors.push(
      "patternEligibility includes CRITIQUE but allowParallelExecution is false",
    );
  }
  if (profile.escalation.maxAttempts < profile.escalation.maxStages + 1) {
    errors.push(
      "escalation.maxAttempts must be at least escalation.maxStages + 1 to allow one initial attempt",
    );
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true, profile, errors: [] };
}

/**
 * Deterministic canonical JSON. Used for fingerprints and decision replay so
 * that identical inputs always produce identical bytes.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    typeof item === "bigint" ? item.toString() : item,
  ) ?? "null";
}
