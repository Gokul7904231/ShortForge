/**
 * ShortForge / FactoryOS — Wave 8 Routing Policy
 *
 * Configuration for the adaptive routing engine: ranking weights, effort
 * profiles, default execution patterns per task category, and local-first
 * policy. Everything here is static, versioned and owner-controlled.
 *
 * Production ranking weights are NEVER mutated automatically. Changing them is
 * a policy-version bump, reviewed by a human (see RoutingDecisionRecord).
 */

import type {
  EffortProfile,
  ExecutionPattern,
  TaskCategory,
} from "./TaskProfileContracts";

export interface RoutingWeights {
  /** Historical/benchmark quality for the task category, 0..100. */
  readonly quality: number;
  /** Observed reliability from the health ledger, 0..1. */
  readonly reliability: number;
  /** Latency score, 0..1 (higher is better). */
  readonly latency: number;
  /** Cost score, 0..1 (higher is better/cheaper). */
  readonly cost: number;
  /** Local-vs-cloud preference, 0..1. */
  readonly locality: number;
}

export const DEFAULT_ROUTING_WEIGHTS: RoutingWeights = {
  quality: 0.4,
  reliability: 0.25,
  latency: 0.15,
  cost: 0.15,
  locality: 0.05,
};

export interface EffortProfileConfig {
  readonly profile: EffortProfile;
  /** Preferred pattern for this effort level. */
  readonly preferredPattern: ExecutionPattern;
  /** Hard ceiling on escalation stages. */
  readonly maxEscalationStages: number;
  /** Hard ceiling on total model attempts. */
  readonly maxAttempts: number;
  /** Hard ceiling on CRITIQUE reviewers. */
  readonly maxReviewers: number;
  /** Multiplier applied to the task's cost budget ceiling. */
  readonly costBudgetMultiplier: number;
  /** Multiplier applied to the task's latency deadline. */
  readonly latencyBudgetMultiplier: number;
  /** Whether an independent LLM evaluator may be used for qualitative checks. */
  readonly allowQualitativeEvaluator: boolean;
}

export const EFFORT_PROFILE_CONFIGS: Readonly<
  Record<EffortProfile, EffortProfileConfig>
> = {
  STANDARD: {
    profile: "STANDARD",
    preferredPattern: "SINGLE",
    maxEscalationStages: 1,
    maxAttempts: 2,
    maxReviewers: 1,
    costBudgetMultiplier: 1,
    latencyBudgetMultiplier: 1,
    allowQualitativeEvaluator: false,
  },
  HIGH: {
    profile: "HIGH",
    preferredPattern: "CASCADE",
    maxEscalationStages: 2,
    maxAttempts: 3,
    maxReviewers: 3,
    costBudgetMultiplier: 1.5,
    latencyBudgetMultiplier: 1.5,
    allowQualitativeEvaluator: true,
  },
  MAX: {
    profile: "MAX",
    preferredPattern: "CRITIQUE",
    maxEscalationStages: 3,
    maxAttempts: 4,
    maxReviewers: 5,
    costBudgetMultiplier: 2,
    latencyBudgetMultiplier: 2,
    allowQualitativeEvaluator: true,
  },
};

/**
 * Default execution pattern per task category. These are defaults, not
 * immutable rules: a profile's `patternEligibility` and the effort profile
 * can override them, subject to hard constraints.
 */
export const DEFAULT_PATTERN_BY_CATEGORY: Readonly<
  Record<TaskCategory, ExecutionPattern>
> = {
  METADATA_EXTRACTION: "SINGLE",
  SCENE_ANALYSIS: "SINGLE",
  TEMPLATE_SELECTION: "SINGLE",
  VISUAL_PROMPT_GENERATION: "SINGLE",
  STRUCTURED_JSON_GENERATION: "SINGLE",
  SCRIPT_GENERATION: "CASCADE",
  SCRIPT_REVISION: "CASCADE",
  CODE_GENERATION: "CASCADE",
  RESEARCH_SYNTHESIS: "CRITIQUE",
  FACTUAL_VERIFICATION: "CRITIQUE",
  QUALITY_EVALUATION: "CRITIQUE",
};

export interface LocalFirstPolicyConfig {
  /** Whether local execution is preferred when eligible. */
  readonly enabled: boolean;
  /** Whether cloud escalation is permitted at all. */
  readonly allowCloudEscalation: boolean;
  /** Categories that are always routed to a qualified local model first. */
  readonly localPreferredCategories: readonly TaskCategory[];
}

export const DEFAULT_LOCAL_FIRST_POLICY: LocalFirstPolicyConfig = {
  enabled: true,
  allowCloudEscalation: true,
  localPreferredCategories: [
    "METADATA_EXTRACTION",
    "SCENE_ANALYSIS",
    "TEMPLATE_SELECTION",
  ],
};

export interface AdaptiveRoutingPolicy {
  readonly policyVersion: string;
  readonly weights: RoutingWeights;
  readonly effortProfiles: Readonly<Record<EffortProfile, EffortProfileConfig>>;
  readonly defaultPatternByCategory: Readonly<
    Record<TaskCategory, ExecutionPattern>
  >;
  readonly localFirst: LocalFirstPolicyConfig;
}

export const DEFAULT_ADAPTIVE_ROUTING_POLICY: AdaptiveRoutingPolicy = {
  policyVersion: "wave8-adaptive-routing:v1",
  weights: DEFAULT_ROUTING_WEIGHTS,
  effortProfiles: EFFORT_PROFILE_CONFIGS,
  defaultPatternByCategory: DEFAULT_PATTERN_BY_CATEGORY,
  localFirst: DEFAULT_LOCAL_FIRST_POLICY,
};

/**
 * Validates a policy object. Invalid policies are rejected outright rather
 * than being silently merged, so a malformed config file can never produce a
 * half-applied routing policy.
 */
export function validateRoutingPolicy(input: unknown): {
  valid: boolean;
  policy?: AdaptiveRoutingPolicy;
  errors: string[];
} {
  const errors: string[] = [];

  if (!input || typeof input !== "object") {
    return { valid: false, errors: ["policy must be an object"] };
  }

  const candidate = input as Partial<AdaptiveRoutingPolicy>;

  if (!candidate.policyVersion || typeof candidate.policyVersion !== "string") {
    errors.push("policyVersion is required");
  }

  const weights = candidate.weights;
  if (!weights || typeof weights !== "object") {
    errors.push("weights are required");
  } else {
    const entries = Object.entries(weights);
    if (entries.length === 0) {
      errors.push("weights must not be empty");
    }
    let total = 0;
    for (const [name, value] of entries) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        errors.push(`weight ${name} must be a finite non-negative number`);
        continue;
      }
      total += value;
    }
    if (total <= 0) {
      errors.push("weight sum must be greater than zero");
    }
  }

  if (!candidate.effortProfiles) {
    errors.push("effortProfiles are required");
  }
  if (!candidate.defaultPatternByCategory) {
    errors.push("defaultPatternByCategory is required");
  }
  if (!candidate.localFirst) {
    errors.push("localFirst policy is required");
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    policy: {
      policyVersion: candidate.policyVersion!,
      weights: weights as RoutingWeights,
      effortProfiles: candidate.effortProfiles!,
      defaultPatternByCategory: candidate.defaultPatternByCategory!,
      localFirst: candidate.localFirst!,
    },
    errors: [],
  };
}
