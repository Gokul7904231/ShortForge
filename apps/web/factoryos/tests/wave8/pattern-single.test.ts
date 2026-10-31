import { describe, expect, it, vi } from "vitest";
import { executeSingle } from "../../../factoryos/core/intelligence/patterns/ExecutionPatterns";
import { PatternBudget } from "../../../factoryos/core/intelligence/patterns/PatternBudget";
import { EFFORT_PROFILE_CONFIGS } from "../../../factoryos/core/routing/RoutingPolicy";
import type { TaskProfile } from "../../../factoryos/core/routing/TaskProfileContracts";
import type { RouteCandidate } from "../../../factoryos/core/routing/AdaptiveRouteEngine";
import type { PatternExecutorDeps } from "../../../factoryos/core/intelligence/patterns/ExecutionPatterns";
import type { TreasuryAdmissionLike } from "../../../factoryos/core/intelligence/patterns/PatternBudget";

function makeProfile(overrides: Partial<TaskProfile> = {}): TaskProfile {
  return {
    taskId: "task-single",
    category: "STRUCTURED_JSON_GENERATION",
    complexity: "MODERATE",
    criticality: "MEDIUM",
    effort: "STANDARD",
    outputFormat: "JSON",
    hard: {
      dataClassification: "PUBLIC",
      permittedProviders: [],
      requiredCapabilities: ["STRUCTURED_JSON"],
      maxCostUsd: 0.25,
      maxTotalTokens: 32000,
      deadlineMs: 120000,
      requiredQualityTier: "BASELINE",
      allowExternalProviders: true,
    },
    soft: { preferLocal: false, preferredProviders: [], preferredModels: [] },
    patternEligibility: ["SINGLE"],
    escalation: { maxStages: 1, maxAttempts: 2 },
    reviewers: { maxReviewers: 1, reviewerTimeoutMs: 30000, focusAreas: [] },
    allowParallelExecution: false,
    requiresHumanApproval: false,
    retry: { maxRetries: 1, backoffMultiplier: 1 },
    minContextTokens: 8000,
    maxOutputTokens: 2048,
    ...overrides,
  };
}

function makeMockDeps(
  selectedCandidate: RouteCandidate,
  output: unknown,
  validation: { valid: boolean; reason?: string },
  costUsd = 0.01,
  latencyMs = 500,
) {
  const treasury: TreasuryAdmissionLike = {
    reserveModelInvocation: async () => ({
      attemptId: "attempt_0",
      reservedUsd: costUsd,
      remainingUsd: costUsd,
      ok: true,
    }),
    settleAttemptSuccess: async () => {},
    settleAttemptFailure: async () => {},
  };
  const deps: PatternExecutorDeps = {
    route: async () => ({
      decision: {
        record: {
          decisionId: "rte_test",
          taskId: "task-single",
          category: "STRUCTURED_JSON_GENERATION",
          criticality: "MEDIUM",
          pattern: "SINGLE",
          effort: "STANDARD",
          selectedProviderId: selectedCandidate.providerId,
          selectedModelId: selectedCandidate.modelId,
          selectedIsLocal: selectedCandidate.isLocal,
          eligibleCandidates: [],
          rejections: [],
          rationale: "test",
          budgetUsd: 0.25,
          estimatedCostUsd: costUsd,
          deadlineMs: 120000,
          selectedAt: new Date().toISOString(),
          policyVersion: "wave8-adaptive-routing:v1",
          shadow: false,
        },
      } as never,
      selected: selectedCandidate,
    }),
    execute: async () => ({ output, costUsd, latencyMs }),
    validate: () => validation,
    recordOutcome: vi.fn(),
  };
  return { deps, treasury };
}

describe("Wave 8.3 Pattern SINGLE", () => {
  it("returns SUCCESS for valid output", async () => {
    const candidate = {
      providerId: "local-llama",
      modelId: "llama-3.1-8b",
      isLocal: true,
      isPaid: false,
      capabilities: ["STRUCTURED_JSON"],
      maxContextTokens: 32000,
      supportsStructuredJson: true,
      costPer1kTokensUsd: 0,
      baselineLatencyMs: 200,
      available: true,
    };
    const { deps, treasury } = makeMockDeps(
      candidate,
      { result: "ok" },
      { valid: true },
    );
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    const result = await executeSingle(makeProfile(), deps, budget);
    expect(result.kind).toBe("SUCCESS");
    expect(result.attempts).toHaveLength(1);
    expect(result.finalOutput).toEqual({ result: "ok" });
    expect(result.totalCostUsd).toBe(0.01);
  });

  it("returns VALIDATION_FAILURE for invalid output", async () => {
    const candidate = {
      providerId: "local-llama",
      modelId: "llama-3.1-8b",
      isLocal: true,
      isPaid: false,
      capabilities: ["STRUCTURED_JSON"],
      maxContextTokens: 32000,
      supportsStructuredJson: true,
      costPer1kTokensUsd: 0,
      baselineLatencyMs: 200,
      available: true,
    };
    const { deps, treasury } = makeMockDeps(
      candidate,
      "not json",
      { valid: false, reason: "missing mandatory field" },
    );
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    const result = await executeSingle(makeProfile(), deps, budget);
    expect(result.kind).toBe("VALIDATION_FAILURE");
    expect(result.failureKind).toBe("MISSING_MANDATORY_FIELD");
  });

  it("returns NO_ELIGIBLE_CANDIDATE when router finds nothing", async () => {
    const deps: PatternExecutorDeps = {
      route: async () => ({
        decision: { record: {} as never },
        selected: undefined,
      }),
      execute: async () => ({ output: {}, costUsd: 0, latencyMs: 0 }),
      validate: () => ({ valid: true }),
      recordOutcome: vi.fn(),
    };
    const treasury: TreasuryAdmissionLike = {
      reserveModelInvocation: async () => ({ attemptId: "", reservedUsd: 0, remainingUsd: 0, ok: false }),
      settleAttemptSuccess: async () => {},
      settleAttemptFailure: async () => {},
    };
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    const result = await executeSingle(makeProfile(), deps, budget);
    expect(result.kind).toBe("NO_ELIGIBLE_CANDIDATE");
  });

  it("returns BUDGET_EXHAUSTED when reservation fails", async () => {
    const candidate = {
      providerId: "local-llama",
      modelId: "llama-3.1-8b",
      isLocal: true,
      isPaid: false,
      capabilities: ["STRUCTURED_JSON"],
      maxContextTokens: 32000,
      supportsStructuredJson: true,
      costPer1kTokensUsd: 0,
      baselineLatencyMs: 200,
      available: true,
    };
    const deps: PatternExecutorDeps = {
      route: async () => ({
        decision: { record: {} as never },
        selected: candidate,
      }),
      execute: async () => ({ output: {}, costUsd: 0, latencyMs: 0 }),
      validate: () => ({ valid: true }),
      recordOutcome: vi.fn(),
    };
    const treasury: TreasuryAdmissionLike = {
      reserveModelInvocation: async () => ({ attemptId: "", reservedUsd: 0, remainingUsd: 0, ok: false }),
      settleAttemptSuccess: async () => {},
      settleAttemptFailure: async () => {},
    };
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    const result = await executeSingle(makeProfile(), deps, budget);
    expect(result.kind).toBe("BUDGET_EXHAUSTED");
  });
});
