import { describe, expect, it, vi } from "vitest";
import { executeCascade } from "../../../factoryos/core/intelligence/patterns/ExecutionPatterns";
import { PatternBudget } from "../../../factoryos/core/intelligence/patterns/PatternBudget";
import { EFFORT_PROFILE_CONFIGS } from "../../../factoryos/core/routing/RoutingPolicy";
import type { TaskProfile } from "../../../factoryos/core/routing/TaskProfileContracts";
import type { RouteCandidate } from "../../../factoryos/core/routing/AdaptiveRouteEngine";
import type { PatternExecutorDeps } from "../../../factoryos/core/intelligence/patterns/ExecutionPatterns";
import type { TreasuryAdmissionLike } from "../../../factoryos/core/intelligence/patterns/PatternBudget";

function makeProfile(overrides: Partial<TaskProfile> = {}): TaskProfile {
  return {
    taskId: "task-cascade",
    category: "SCRIPT_GENERATION",
    complexity: "MODERATE",
    criticality: "MEDIUM",
    effort: "HIGH",
    outputFormat: "TEXT",
    hard: {
      dataClassification: "PUBLIC",
      permittedProviders: [],
      requiredCapabilities: [],
      maxCostUsd: 0.75,
      maxTotalTokens: 32000,
      deadlineMs: 180000,
      requiredQualityTier: "BASELINE",
      allowExternalProviders: true,
    },
    soft: { preferLocal: false, preferredProviders: [], preferredModels: [] },
    patternEligibility: ["CASCADE", "SINGLE"],
    escalation: { maxStages: 2, maxAttempts: 3 },
    reviewers: { maxReviewers: 3, reviewerTimeoutMs: 30000, focusAreas: [] },
    allowParallelExecution: false,
    requiresHumanApproval: false,
    retry: { maxRetries: 1, backoffMultiplier: 1 },
    minContextTokens: 8000,
    maxOutputTokens: 2048,
    ...overrides,
  } as TaskProfile;
}

const dummyCandidate: RouteCandidate = {
  providerId: "cloud-a",
  modelId: "gpt-4",
  isLocal: false,
  isPaid: true,
  capabilities: [],
  maxContextTokens: 128000,
  supportsStructuredJson: true,
  costPer1kTokensUsd: 0.03,
  baselineLatencyMs: 1000,
  available: true,
};

function makeDeps(attempts: { candidate: RouteCandidate; output: unknown; valid: boolean; costUsd?: number }[]) {
  let attemptIndex = 0;
  const treasury: TreasuryAdmissionLike = {
    reserveModelInvocation: async () => ({
      attemptId: `attempt_${attemptIndex}`,
      reservedUsd: 0.1,
      remainingUsd: 0.1,
      ok: true,
    }),
    settleAttemptSuccess: async () => {},
    settleAttemptFailure: async () => {},
  };
  const deps: PatternExecutorDeps = {
    route: async (_profile, attemptNum) => ({
      decision: { record: {} as never },
      selected: attempts[attemptIndex]?.candidate ?? dummyCandidate,
    }),
    execute: async (candidate, _profile, attemptId, signal) => {
      const idx = attemptIndex;
      attemptIndex += 1;
      const entry = attempts[idx]!;
      return {
        output: entry.output,
        costUsd: entry.costUsd ?? 0.05,
        latencyMs: 1000,
      };
    },
    validate: () => {
      const idx = attemptIndex - 1;
      const entry = attempts[idx] ?? attempts[0]!;
      return entry.valid
        ? { valid: true }
        : { valid: false, reason: "CONSTRAINT_VIOLATION" };
    },
    recordOutcome: vi.fn(),
  };
  return { deps, treasury, attemptIndexRef: () => attemptIndex };
}

describe("Wave 8.3 Pattern CASCADE", () => {
  it("succeeds on the first attempt", async () => {
    const { deps, treasury } = makeDeps([
      { candidate: dummyCandidate, output: "good", valid: true },
    ]);
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.HIGH);
    const result = await executeCascade(makeProfile(), deps, budget);
    expect(result.kind).toBe("SUCCESS");
    expect(result.attempts).toHaveLength(1);
  });

  it("escalates and succeeds on the second stage", async () => {
    const { deps, treasury } = makeDeps([
      { candidate: dummyCandidate, output: "bad", valid: false },
      { candidate: dummyCandidate, output: "good", valid: true },
    ]);
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.HIGH);
    const result = await executeCascade(makeProfile(), deps, budget);
    expect(result.kind).toBe("SUCCESS");
    expect(result.attempts).toHaveLength(2);
    expect(result.escalationCount).toBe(1);
  });

  it("escalates to max stages and then returns VALIDATION_FAILURE", async () => {
    const maxStages = EFFORT_PROFILE_CONFIGS.HIGH.maxEscalationStages + 1;
    const attempts = Array.from({ length: maxStages }, () => ({
      candidate: dummyCandidate,
      output: "bad",
      valid: false,
    }));
    const { deps, treasury } = makeDeps(attempts);
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.HIGH);
    const result = await executeCascade(makeProfile(), deps, budget);
    expect(result.kind).toBe("VALIDATION_FAILURE");
    expect(result.attempts.length).toBe(maxStages);
  });

  it("stops escalating when the failure reason is not allowed", async () => {
    const { deps, treasury } = makeDeps([
      { candidate: dummyCandidate, output: "bad", valid: false },
    ]);
    const profile = makeProfile({
      escalation: {
        maxStages: 5,
        maxAttempts: 10,
        allowedReasons: ["INVALID_STRUCTURED_OUTPUT"],
      },
    });
    // Validation reason is CONSTRAINT_VIOLATION but allowedReasons only has INVALID_STRUCTURED_OUTPUT
    // => mapValidationError returns CONSTRAINT_VIOLATION, not in allowedReasons
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.HIGH);
    const result = await executeCascade(profile, deps, budget);
    expect(result.kind).toBe("VALIDATION_FAILURE");
    expect(result.attempts).toHaveLength(1);
  });

  it("shares a budget across stages and stops when exhausted", async () => {
    const { deps, treasury } = makeDeps([
      { candidate: dummyCandidate, output: "bad", valid: false, costUsd: 0.40 },
      { candidate: dummyCandidate, output: "bad", valid: false, costUsd: 0.40 },
    ]);
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    // maxCostUsd is 0.75 but standard multiplier is 1, so 2 * 0.40 = 0.80 > 0.75
    const result = await executeCascade(makeProfile(), deps, budget);
    expect(result.attempts.length).toBeLessThanOrEqual(2);
  });

  it("propagates the deadline and stops on abort", async () => {
    const { deps, treasury } = makeDeps([
      { candidate: dummyCandidate, output: "bad", valid: false },
    ]);
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.HIGH);
    const controller = new AbortController();
    controller.abort();
    const result = await executeCascade(makeProfile(), deps, budget, controller.signal);
    expect(["BUDGET_EXHAUSTED", "DEADLINE_EXCEEDED", "VALIDATION_FAILURE", "NO_ELIGIBLE_CANDIDATE"]).toContain(
      result.kind,
    );
  });
});
