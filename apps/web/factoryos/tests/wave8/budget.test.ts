import { describe, expect, it, vi } from "vitest";
import { PatternBudget } from "../../../factoryos/core/intelligence/patterns/PatternBudget";
import { EFFORT_PROFILE_CONFIGS } from "../../../factoryos/core/routing/RoutingPolicy";
import type { TaskProfile } from "../../../factoryos/core/routing/TaskProfileContracts";
import { sanitizeDecisionRecord } from "../../../factoryos/core/routing/RoutingDecisionRecord";
import type { OutcomeRecord } from "../../../factoryos/core/routing/RoutingOutcomeStore";
import type { TreasuryAdmissionLike } from "../../../factoryos/core/intelligence/patterns/PatternBudget";

function makeProfile(overrides: Partial<TaskProfile> = {}): TaskProfile {
  return {
    taskId: "task-budget",
    category: "SCRIPT_GENERATION",
    complexity: "MODERATE",
    criticality: "MEDIUM",
    effort: "STANDARD",
    outputFormat: "TEXT",
    hard: {
      dataClassification: "PUBLIC",
      permittedProviders: [],
      requiredCapabilities: [],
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
  } as TaskProfile;
}

describe("Wave 8.3 PatternBudget", () => {
  it("produces a deterministic attemptId for the same attempt index", () => {
    const treasury: TreasuryAdmissionLike = {
      reserveModelInvocation: vi.fn(async () => ({
        attemptId: "",
        reservedUsd: 0,
        remainingUsd: 0,
        ok: true,
      })),
      settleAttemptSuccess: vi.fn(),
      settleAttemptFailure: vi.fn(),
    };
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    const id1 = budget.allocateAttemptId(1);
    const id2 = budget.allocateAttemptId(1);
    expect(id1).toBe(id2);
    expect(id1).toMatch(/^attempt_/);
  });

  it("different attempt indices produce different attemptIds", () => {
    const treasury: TreasuryAdmissionLike = {
      reserveModelInvocation: vi.fn(async () => ({ attemptId: "", reservedUsd: 0, remainingUsd: 0, ok: true })),
      settleAttemptSuccess: vi.fn(),
      settleAttemptFailure: vi.fn(),
    };
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    expect(budget.allocateAttemptId(1)).not.toBe(budget.allocateAttemptId(2));
  });

  it("delegates to Treasury for reservation", async () => {
    const treasury: TreasuryAdmissionLike = {
      reserveModelInvocation: vi.fn(async (input) => ({
        attemptId: input.attemptId,
        reservedUsd: 0.1,
        remainingUsd: 0.15,
        ok: true,
      })),
      settleAttemptSuccess: vi.fn(),
      settleAttemptFailure: vi.fn(),
    };
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    const result = await budget.reserve(makeProfile(), 1);
    expect(result).not.toBeNull();
    expect(treasury.reserveModelInvocation).toHaveBeenCalledTimes(1);
    expect(treasury.reserveModelInvocation.mock.calls[0]![0].attemptId).toBe(
      budget.allocateAttemptId(1),
    );
  });

  it("returns null when the budget ceiling is exhausted", async () => {
    const treasury: TreasuryAdmissionLike = {
      reserveModelInvocation: vi.fn(async () => ({ attemptId: "", reservedUsd: 0.3, remainingUsd: 0, ok: true })),
      settleAttemptSuccess: vi.fn(),
      settleAttemptFailure: vi.fn(),
    };
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    // First reserve succeeds (0.1 < 0.25), settle spends the full ceiling.
    const first = await budget.reserve(makeProfile(), 1);
    expect(first).not.toBeNull();
    await budget.settleSuccess(budget.allocateAttemptId(1), 0.25);
    // Now budget is exhausted.
    const second = await budget.reserve(makeProfile(), 2);
    expect(second).toBeNull();
  });

  it("tracks spent cost across settleSuccess calls", async () => {
    const treasury: TreasuryAdmissionLike = {
      reserveModelInvocation: vi.fn(async () => ({ attemptId: "", reservedUsd: 0, remainingUsd: 0.25, ok: true })),
      settleAttemptSuccess: vi.fn(),
      settleAttemptFailure: vi.fn(),
    };
    const budget = new PatternBudget(treasury, EFFORT_PROFILE_CONFIGS.STANDARD);
    await budget.reserve(makeProfile(), 1);
    await budget.settleSuccess(budget.allocateAttemptId(1), 0.10);
    await budget.reserve(makeProfile(), 2);
    await budget.settleSuccess(budget.allocateAttemptId(2), 0.08);
    // 0.18 spent, 0.07 remaining
    const third = await budget.reserve(makeProfile(), 3);
    expect(third).not.toBeNull();
    await budget.settleSuccess(budget.allocateAttemptId(3), 0.07);
    const fourth = await budget.reserve(makeProfile(), 4);
    expect(fourth).toBeNull();
  });
});

describe("Wave 8.7 sanitizeDecisionRecord never leaks allowlist-missing fields", () => {
  it("strips fields outside ALLOWED_DECISION_FIELDS", () => {
    const dirty = {
      decisionId: "x",
      taskId: "t",
      category: "SCRIPT_GENERATION" as const,
      criticality: "MEDIUM" as const,
      pattern: "SINGLE" as const,
      effort: "STANDARD" as const,
      selectedProviderId: "p",
      selectedModelId: "m",
      selectedIsLocal: false,
      eligibleCandidates: [],
      rejections: [],
      rationale: "ok",
      budgetUsd: 0.25,
      estimatedCostUsd: 0.01,
      deadlineMs: 120000,
      selectedAt: "now",
      policyVersion: "v1",
      shadow: false,
      // These must be stripped:
      prompt: "secret prompt",
      apiKey: "sk-secret",
      output: "model output text",
      internalMemo: "do not leak",
    } as never;
    const sanitized = sanitizeDecisionRecord(dirty as never);
    expect(sanitized).not.toHaveProperty("prompt");
    expect(sanitized).not.toHaveProperty("apiKey");
    expect(sanitized).not.toHaveProperty("output");
    expect(sanitized).not.toHaveProperty("internalMemo");
    expect(sanitized.decisionId).toBe("x");
  });
});
