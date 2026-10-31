/**
 * ShortForge / FactoryOS — Wave 8 Execution Patterns
 *
 * Three execution patterns: SINGLE, CASCADE, CRITIQUE. Each runs model
 * invocations through IntelligentRouter/AIRuntime and Treasury, with
 * structured-output validation, bounded escalation, and shared budgets.
 *
 * No pattern auto-approves a model's output. Validation is deterministic
 * (schema + mandatory fields + task constraints). Only qualitative checks
 * may use an independent LLM evaluator, and only when the effort profile
 * explicitly permits it.
 *
 * Reviewers in CRITIQUE run as parallel TaskDAG nodes: each gets an
 * independent task identity, a per-reviewer timeout, and the shared mission
 * budget. A single confirmed objective violation fails the task regardless
 * of reviewer majority.
 */

import type { TaskProfile } from "../../routing/TaskProfileContracts";
import type {
  RouteCandidate,
  RouteDecision,
} from "../../routing/AdaptiveRouteEngine";
import type { RoutingDecisionRecord } from "../../routing/RoutingDecisionRecord";
import type { PatternBudget } from "./PatternBudget";

/** Result of a single model attempt. */
export interface AttemptResult {
  readonly success: boolean;
  readonly modelId: string;
  readonly providerId: string;
  readonly attemptId: string;
  readonly output: unknown;
  readonly validation: ValidationOutcome;
  readonly costUsd?: number;
  readonly latencyMs?: number;
  readonly error?: string;
}

export interface ValidationOutcome {
  readonly valid: boolean;
  /** Why the output failed validation, if applicable. */
  readonly reason?: string;
  /** Structured detail for programmatic escalation decisions. */
  readonly detail?: Record<string, unknown>;
}

export type ValidationFailureKind =
  | "INVALID_STRUCTURED_OUTPUT"
  | "MISSING_MANDATORY_FIELD"
  | "CONSTRAINT_VIOLATION"
  | "QUALITY_THRESHOLD_FAILURE"
  | "FACTUAL_VERIFICATION_FAILURE";

/** The terminal result of a pattern invocation. */
export type PatternResult =
  | {
      readonly kind: "SUCCESS";
      readonly attempts: readonly AttemptResult[];
      readonly finalOutput: unknown;
      readonly decision: RoutingDecisionRecord;
      readonly totalCostUsd: number;
      readonly totalLatencyMs: number;
      readonly escalationCount: number;
    }
  | {
      readonly kind: "VALIDATION_FAILURE";
      readonly attempts: readonly AttemptResult[];
      readonly decision: RoutingDecisionRecord;
      readonly failureKind: ValidationFailureKind;
      readonly totalCostUsd: number;
      /** The output did not pass deterministic validation. */
      readonly lastOutput: unknown;
    }
  | {
      readonly kind: "BUDGET_EXHAUSTED";
      readonly attempts: readonly AttemptResult[];
      readonly decision: RoutingDecisionRecord;
      readonly totalCostUsd: number;
      readonly reason: string;
    }
  | {
      readonly kind: "DEADLINE_EXCEEDED";
      readonly attempts: readonly AttemptResult[];
      readonly decision: RoutingDecisionRecord;
      readonly totalCostUsd: number;
      readonly reason: string;
    }
  | {
      readonly kind: "NO_ELIGIBLE_CANDIDATE";
      readonly decision: RoutingDecisionRecord;
      readonly reason: string;
    };

export interface PatternExecutorDeps {
  /**
   * Selects a route for a given attempt. Must consult AdaptiveRouteEngine
   * (which consults Treasury). Returns the decision record for tracing.
   */
  route(
    profile: TaskProfile,
    attempt: number,
  ): Promise<{
    decision: RouteDecision;
    selected?: RouteCandidate;
  }>;
  /**
   * Executes one model invocation for the given candidate. Must reserve
   * budget with Treasury beforehand (via deterministic attemptId from
   * PatternBudget). Returns the raw model output for validation.
   */
  execute(
    candidate: RouteCandidate,
    profile: TaskProfile,
    attemptId: string,
    signal?: AbortSignal,
  ): Promise<{ output: unknown; costUsd: number; latencyMs: number }>;
  /**
   * Validates structured output. Must be deterministic and offline:
   * schema + mandatory fields + task constraints.
   */
  validate(
    output: unknown,
    profile: TaskProfile,
  ): ValidationOutcome;
  /** Records a routing outcome (pattern, cost, latency, validation). */
  recordOutcome: (outcome: {
    taskId: string;
    category: string;
    providerId: string;
    modelId: string;
    pattern: string;
    effort: string;
    latencyMs: number;
    tokens: number;
    estimatedCostUsd: number;
    actualCostUsd: number;
    validationValid: boolean;
    escalationCount: number;
    policyVersion: string;
  }) => void;
}

/**
 * SINGLE: one route → execute → validate. No escalation. Budget envelope
 * is the task ceiling.
 */
export async function executeSingle(
  profile: TaskProfile,
  deps: PatternExecutorDeps,
  budget: PatternBudget,
  signal?: AbortSignal,
): Promise<PatternResult> {
  const route = await deps.route(profile, 1);
  if (!route.selected) {
    return {
      kind: "NO_ELIGIBLE_CANDIDATE",
      decision: route.decision.record,
      reason: "AdaptiveRouteEngine found no qualified candidate",
    };
  }

  const attemptId = budget.allocateAttemptId(1);
  const reservation = await budget.reserve(profile, 1);
  if (!reservation) {
    return {
      kind: "BUDGET_EXHAUSTED",
      attempts: [],
      decision: route.decision.record,
      totalCostUsd: 0,
      reason: "insufficient budget for single attempt",
    };
  }

  const start = Date.now();
  try {
    const result = await deps.execute(route.selected, profile, attemptId, signal);
    const elapsed = Date.now() - start;
    const validation = deps.validate(result.output, profile);
    const attempt: AttemptResult = {
      success: validation.valid,
      modelId: route.selected.modelId,
      providerId: route.selected.providerId,
      attemptId,
      output: result.output,
      validation,
      costUsd: result.costUsd,
      latencyMs: result.latencyMs,
    };
    await budget.settleSuccess(attemptId, result.costUsd);
    deps.recordOutcome({
      taskId: profile.taskId,
      category: profile.category,
      providerId: route.selected.providerId,
      modelId: route.selected.modelId,
      pattern: "SINGLE",
      effort: profile.effort,
      latencyMs: elapsed,
      tokens: 0,
      estimatedCostUsd: route.decision.record.estimatedCostUsd,
      actualCostUsd: result.costUsd,
      validationValid: validation.valid,
      escalationCount: 0,
      policyVersion: route.decision.record.policyVersion,
    });

    if (!validation.valid) {
      return {
        kind: "VALIDATION_FAILURE",
        attempts: [attempt],
        decision: route.decision.record,
        failureKind: mapValidationError(validation),
        totalCostUsd: result.costUsd,
        lastOutput: result.output,
      };
    }

    return {
      kind: "SUCCESS",
      attempts: [attempt],
      finalOutput: result.output,
      decision: route.decision.record,
      totalCostUsd: result.costUsd,
      totalLatencyMs: elapsed,
      escalationCount: 0,
    };
  } catch (error) {
    await budget.settleFailure(attemptId, 0);
    return {
      kind: "VALIDATION_FAILURE",
      attempts: [],
      decision: route.decision.record,
      failureKind: "INVALID_STRUCTURED_OUTPUT",
      totalCostUsd: 0,
      lastOutput: undefined,
    };
  }
}

/**
 * CASCADE: draft → validate → escalate (up to maxStages). Each escalation
 * picks a new route with a new attemptId. Shared budget + deadline propagate.
 * No auto-approve: validation is deterministic; the second model's output
 * must pass the same validator.
 */
export async function executeCascade(
  profile: TaskProfile,
  deps: PatternExecutorDeps,
  budget: PatternBudget,
  signal?: AbortSignal,
): Promise<PatternResult> {
  const attempts: AttemptResult[] = [];
  const maxStages = Math.min(
    profile.escalation.maxStages,
    budget.effortConfig.maxEscalationStages,
  );

  for (let stage = 1; stage <= maxStages + 1; stage += 1) {
    if (signal?.aborted) {
      return incomplete("DEADLINE_EXCEEDED", attempts, profile, budget);
    }

    const route = await deps.route(profile, stage);
    if (!route.selected) {
      if (stage === 1) {
        return {
          kind: "NO_ELIGIBLE_CANDIDATE",
          decision: route.decision.record,
          reason: "no qualified candidate for draft stage",
        };
      }
      return incomplete("BUDGET_EXHAUSTED", attempts, profile, budget);
    }

    const attemptId = budget.allocateAttemptId(stage);
    const reservation = await budget.reserve(profile, stage);
    if (!reservation) {
      return {
        kind: "BUDGET_EXHAUSTED",
        attempts,
        decision: route.decision.record,
        totalCostUsd: attempts.reduce((sum, a) => sum + (a.costUsd ?? 0), 0),
        reason: `budget exhausted before stage ${stage}`,
      };
    }

    const start = Date.now();
    try {
      const result = await deps.execute(route.selected, profile, attemptId, signal);
      const elapsed = Date.now() - start;
      const validation = deps.validate(result.output, profile);
      const attempt: AttemptResult = {
        success: validation.valid,
        modelId: route.selected.modelId,
        providerId: route.selected.providerId,
        attemptId,
        output: result.output,
        validation,
        costUsd: result.costUsd,
        latencyMs: result.latencyMs,
      };
      attempts.push(attempt);
      await budget.settleSuccess(attemptId, result.costUsd);
      deps.recordOutcome({
        taskId: profile.taskId,
        category: profile.category,
        providerId: route.selected.providerId,
        modelId: route.selected.modelId,
        pattern: "CASCADE",
        effort: profile.effort,
        latencyMs: elapsed,
        tokens: 0,
        estimatedCostUsd: route.decision.record.estimatedCostUsd,
        actualCostUsd: result.costUsd,
        validationValid: validation.valid,
        escalationCount: stage - 1,
        policyVersion: route.decision.record.policyVersion,
      });

      if (validation.valid) {
        return {
          kind: "SUCCESS",
          attempts,
          finalOutput: result.output,
          decision: route.decision.record,
          totalCostUsd: attempts.reduce((sum, a) => sum + (a.costUsd ?? 0), 0),
          totalLatencyMs: attempts.reduce((sum, a) => sum + (a.latencyMs ?? 0), 0),
          escalationCount: stage - 1,
        };
      }

      const failureKind = mapValidationError(validation);
      if (!profile.escalation.allowedReasons.includes(failureKind)) {
        return {
          kind: "VALIDATION_FAILURE",
          attempts,
          decision: route.decision.record,
          failureKind,
          totalCostUsd: attempts.reduce((sum, a) => sum + (a.costUsd ?? 0), 0),
          lastOutput: result.output,
        };
      }
    } catch {
      await budget.settleFailure(attemptId, 0);
    }
  }

  // Exhausted all stages without success.
  const totalCost = attempts.reduce((sum, a) => sum + (a.costUsd ?? 0), 0);
  if (attempts.length > 0) {
    const last = attempts[attempts.length - 1]!;
    return {
      kind: "VALIDATION_FAILURE",
      attempts,
      decision: {
        decisionId: `rte_${profile.taskId}_vf`,
        taskId: profile.taskId,
        category: profile.category,
        criticality: profile.criticality,
        pattern: "CASCADE",
        effort: profile.effort,
        selectedProviderId: last.providerId,
        selectedModelId: last.modelId,
        selectedIsLocal: false,
        eligibleCandidates: [],
        rejections: [],
        rationale: "final attempt failed validation",
        budgetUsd: profile.hard.maxCostUsd,
        estimatedCostUsd: totalCost,
        deadlineMs: profile.hard.deadlineMs,
        selectedAt: new Date().toISOString(),
        policyVersion: budget.policyVersion,
        shadow: false,
      },
      failureKind: "INVALID_STRUCTURED_OUTPUT",
      totalCostUsd: totalCost,
      lastOutput: last.output,
    };
  }
  return incomplete("NO_ELIGIBLE_CANDIDATE", attempts, profile, budget);
}

function incomplete(
  kind: "BUDGET_EXHAUSTED" | "DEADLINE_EXCEEDED" | "NO_ELIGIBLE_CANDIDATE",
  attempts: readonly AttemptResult[],
  profile: TaskProfile,
  budget: PatternBudget,
): PatternResult {
  const totalCost = attempts.reduce((sum, a) => sum + (a.costUsd ?? 0), 0);
  if (kind === "NO_ELIGIBLE_CANDIDATE") {
    return {
      kind,
      decision: {
        decisionId: `rte_${profile.taskId}_na`,
        taskId: profile.taskId,
        category: profile.category,
        criticality: profile.criticality,
        pattern: "SINGLE",
        effort: profile.effort,
        selectedProviderId: null,
        selectedModelId: null,
        selectedIsLocal: false,
        eligibleCandidates: [],
        rejections: [],
        rationale: "no routing decision available",
        budgetUsd: profile.hard.maxCostUsd,
        estimatedCostUsd: 0,
        deadlineMs: profile.hard.deadlineMs,
        selectedAt: new Date().toISOString(),
        policyVersion: budget.policyVersion,
        shadow: false,
      },
      reason: "no eligible candidate after escalation",
    };
  }
  return {
    kind,
    attempts,
    decision: {
      decisionId: `rte_${profile.taskId}_incomp`,
      taskId: profile.taskId,
      category: profile.category,
      criticality: profile.criticality,
      pattern: "CASCADE",
      effort: profile.effort,
      selectedProviderId: null,
      selectedModelId: null,
      selectedIsLocal: false,
      eligibleCandidates: [],
      rejections: [],
      rationale: `${kind} with ${attempts.length} attempt(s)`,
      budgetUsd: profile.hard.maxCostUsd,
      estimatedCostUsd: totalCost,
      deadlineMs: profile.hard.deadlineMs,
      selectedAt: new Date().toISOString(),
      policyVersion: budget.policyVersion,
      shadow: false,
    },
    totalCostUsd: totalCost,
    reason: kind === "BUDGET_EXHAUSTED" ? "budget exhausted" : "deadline exceeded",
  };
}

function mapValidationError(validation: ValidationOutcome): ValidationFailureKind {
  if (validation.reason) {
    const r = validation.reason.toLowerCase();
    if (r.includes("constraint")) return "CONSTRAINT_VIOLATION";
    if (r.includes("fact")) return "FACTUAL_VERIFICATION_FAILURE";
    if (r.includes("quality")) return "QUALITY_THRESHOLD_FAILURE";
    if (r.includes("mandatory")) return "MISSING_MANDATORY_FIELD";
  }
  return "INVALID_STRUCTURED_OUTPUT";
}
