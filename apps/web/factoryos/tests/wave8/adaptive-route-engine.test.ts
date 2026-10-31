import { describe, expect, it, beforeEach } from "vitest";
import {
  AdaptiveRouteEngine,
  type RouteCandidate,
} from "../../../factoryos/core/routing/AdaptiveRouteEngine";
import { ModelQualificationRegistry } from "../../../factoryos/core/routing/ModelQualification";
import { ProviderHealthLedger } from "../../../factoryos/core/routing/ProviderHealthLedger";
import { DEFAULT_ADAPTIVE_ROUTING_POLICY } from "../../../factoryos/core/routing/RoutingPolicy";
import { sanitizeDecisionRecord } from "../../../factoryos/core/routing/RoutingDecisionRecord";
import type { TaskProfile } from "../../../factoryos/core/routing/TaskProfileContracts";

function makeProfile(overrides: Partial<TaskProfile> = {}): TaskProfile {
  return {
    taskId: "task-1",
    category: "SCRIPT_GENERATION",
    complexity: "MODERATE",
    criticality: "MEDIUM",
    effort: "STANDARD",
    outputFormat: "TEXT",
    hard: {
      dataClassification: "PUBLIC",
      permittedProviders: [],
      requiredCapabilities: [],
      maxCostUsd: 0.50,
      maxTotalTokens: 32000,
      deadlineMs: 120000,
      requiredQualityTier: "BASELINE",
      allowExternalProviders: true,
    },
    soft: {
      preferLocal: false,
      preferredProviders: [],
      preferredModels: [],
    },
    patternEligibility: [],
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

function makeCandidate(overrides: Partial<RouteCandidate> = {}): RouteCandidate {
  return {
    providerId: "local-llama",
    modelId: "llama-3.1-8b",
    isLocal: true,
    isPaid: false,
    capabilities: ["TEXT_REASONING"],
    maxContextTokens: 32000,
    supportsStructuredJson: true,
    costPer1kTokensUsd: 0,
    baselineLatencyMs: 200,
    available: true,
    ...overrides,
  };
}

function setup(qualificationSeed?: Record<string, Record<string, string>>) {
  const qualification = new ModelQualificationRegistry();
  if (qualificationSeed) {
    qualification.applySeed(
      qualificationSeed as unknown as Record<string, Record<string, string>>,
    );
  }
  const health = new ProviderHealthLedger();
  const engine = new AdaptiveRouteEngine(
    qualification,
    health,
    DEFAULT_ADAPTIVE_ROUTING_POLICY,
  );
  return { engine, qualification, health };
}

describe("Wave 8.3 AdaptiveRouteEngine", () => {
  it("selects the cheapest eligible local candidate", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [
      makeCandidate({ providerId: "cloud-a", modelId: "gpt-4", isLocal: false, costPer1kTokensUsd: 0.02 }),
      makeCandidate({ providerId: "local-llama", modelId: "llama-3.1-8b" }),
    ];
    const decision = engine.decide({
      profile: makeProfile(),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeDefined();
    expect(decision.selected?.providerId).toBe("local-llama");
    expect(decision.record.selectedIsLocal).toBe(true);
  });

  it("rejects an UNKNOWN model (not qualified)", () => {
    const { engine } = setup();
    const candidates = [makeCandidate()];
    const decision = engine.decide({
      profile: makeProfile(),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeUndefined();
    expect(decision.record.rejections.length).toBeGreaterThan(0);
    expect(
      decision.record.rejections.every((r) => r.code === "NOT_QUALIFIED"),
    ).toBe(true);
  });

  it("rejects a PROVISIONAL model for a CRITICAL task", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "PROVISIONAL" },
    });
    const candidates = [makeCandidate()];
    const decision = engine.decide({
      profile: makeProfile({ criticality: "CRITICAL" }),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeUndefined();
    expect(
      decision.record.rejections.some(
        (r) => r.code === "PROVISIONALLY_QUALIFIED_FOR_CRITICAL_TASK",
      ),
    ).toBe(true);
  });

  it("accepts a PROVISIONAL model for a MEDIUM task", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "PROVISIONAL" },
    });
    const candidates = [makeCandidate()];
    const decision = engine.decide({
      profile: makeProfile({ criticality: "MEDIUM" }),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeDefined();
  });

  it("rejects a UNQUALIFIED model even for LOW criticality", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "UNQUALIFIED" },
    });
    const candidates = [makeCandidate()];
    const decision = engine.decide({
      profile: makeProfile({ criticality: "LOW" }),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeUndefined();
    expect(
      decision.record.rejections.some((r) => r.code === "NOT_QUALIFIED"),
    ).toBe(true);
  });

  it("rejects a candidate missing a required capability", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [
      makeCandidate({ capabilities: [] }), // no TEXT_REASONING
    ];
    const decision = engine.decide({
      profile: makeProfile({
        hard: {
          dataClassification: "PUBLIC",
          permittedProviders: [],
          requiredCapabilities: ["TEXT_REASONING"],
          maxCostUsd: 0.50,
          maxTotalTokens: 32000,
          deadlineMs: 120000,
          requiredQualityTier: "BASELINE",
          allowExternalProviders: true,
        },
      }),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeUndefined();
    expect(
      decision.record.rejections.some((r) => r.code === "CAPABILITY_MISSING"),
    ).toBe(true);
  });

  it("rejects RESTRICTED data sent to an external provider", () => {
    const { engine } = setup({
      "cloud-a:gpt-4": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [
      makeCandidate({
        providerId: "cloud-a",
        modelId: "gpt-4",
        isLocal: false,
        capabilities: ["TEXT_REASONING"],
      }),
    ];
    const decision = engine.decide({
      profile: makeProfile({
        hard: {
          dataClassification: "RESTRICTED",
          permittedProviders: [],
          requiredCapabilities: [],
          maxCostUsd: 1.0,
          maxTotalTokens: 32000,
          deadlineMs: 120000,
          requiredQualityTier: "BASELINE",
          allowExternalProviders: true,
        },
      }),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 1.0,
    });
    expect(decision.selected).toBeUndefined();
    expect(
      decision.record.rejections.some((r) => r.code === "PRIVACY_RESTRICTED"),
    ).toBe(true);
  });

  it("rejects a candidate exceeding the context window", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [
      makeCandidate({ maxContextTokens: 1000 }), // below minContextTokens 8000
    ];
    const decision = engine.decide({
      profile: makeProfile(),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeUndefined();
    expect(
      decision.record.rejections.some(
        (r) => r.code === "CONTEXT_WINDOW_TOO_SMALL",
      ),
    ).toBe(true);
  });

  it("rejects a candidate exceeding the total token ceiling", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [makeCandidate()];
    const decision = engine.decide({
      profile: makeProfile(),
      candidates,
      estimatedInputTokens: 31000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeUndefined();
    expect(
      decision.record.rejections.some(
        (r) => r.code === "TOTAL_TOKEN_LIMIT_EXCEEDED",
      ),
    ).toBe(true);
  });

  it("rejects a candidate exceeding the cost budget", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [
      makeCandidate({ costPer1kTokensUsd: 10, maxContextTokens: 64000 }),
    ];
    const decision = engine.decide({
      profile: makeProfile(),
      candidates,
      estimatedInputTokens: 10000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeUndefined();
    expect(
      decision.record.rejections.some((r) => r.code === "COST_EXCEEDS_BUDGET"),
    ).toBe(true);
  });

  it("filters out a provider with an OPEN circuit", () => {
    const { engine, health } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [makeCandidate()];
    for (let i = 0; i < 5; i += 1) {
      health.recordFailure("local-llama", "llama-3.1-8b", "TIMEOUT", "simulated timeout");
    }
    const decision = engine.decide({
      profile: makeProfile(),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    expect(decision.selected).toBeUndefined();
    expect(
      decision.record.rejections.some((r) => r.code === "CIRCUIT_OPEN"),
    ).toBe(true);
  });

  it("allows a provider whose cooldown has elapsed (HALF_OPEN probe)", () => {
    const { engine, health } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [makeCandidate()];
    for (let i = 0; i < 5; i += 1) {
      health.recordFailure("local-llama", "llama-3.1-8b", "TIMEOUT", "simulated");
    }
    // Push well past the 30s base cooldown.
    const decision = engine.decide(
      {
        profile: makeProfile(),
        candidates,
        estimatedInputTokens: 1000,
        remainingBudgetUsd: 0.50,
      },
      Date.now() + 300_000,
    );
    expect(decision.selected).toBeDefined();
  });

  it("produces deterministic decisions for identical inputs + snapshot", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
      "cloud-a:gpt-4": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [
      makeCandidate({ providerId: "cloud-a", modelId: "gpt-4", isLocal: false, costPer1kTokensUsd: 0.01, historicalQuality: 60 }),
      makeCandidate({ providerId: "local-llama", modelId: "llama-3.1-8b", costPer1kTokensUsd: 0, historicalQuality: 80 }),
    ];
    const req = {
      profile: makeProfile(),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    };
    const snapshot = health => health.snapshot();
    const first = engine.decide(req);
    const second = engine.decide(req);
    expect(first.record.decisionId).toBe(second.record.decisionId);
    expect(first.record.selectedModelId).toBe(second.record.selectedModelId);
  });

  it("tie-break is lexicographic, not input-order dependent", () => {
    const { engine } = setup({
      "b:beta": { SCRIPT_GENERATION: "QUALIFIED" },
      "a:alpha": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidatesAB = [
      makeCandidate({ providerId: "a", modelId: "alpha", costPer1kTokensUsd: 0.01 }),
      makeCandidate({ providerId: "b", modelId: "beta", costPer1kTokensUsd: 0.01 }),
    ];
    const candidatesBA = [candidatesAB[1], candidatesAB[0]];
    const reqAB = { profile: makeProfile(), candidates: candidatesAB, estimatedInputTokens: 1000, remainingBudgetUsd: 0.50 };
    const reqBA = { profile: makeProfile(), candidates: candidatesBA, estimatedInputTokens: 1000, remainingBudgetUsd: 0.50 };
    const first = engine.decide(reqAB);
    const second = engine.decide(reqBA);
    expect(first.record.selectedProviderId).toBe("a");
    expect(second.record.selectedProviderId).toBe("a");
  });

  it("sanitized record contains no unexpected fields", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [makeCandidate()];
    const decision = engine.decide({
      profile: makeProfile(),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.50,
    });
    const sanitized = sanitizeDecisionRecord(decision.record);
    expect(sanitized).not.toHaveProperty("secret");
    expect(sanitized).not.toHaveProperty("apiKey");
    expect(sanitized).not.toHaveProperty("prompt");
    expect(sanitized).not.toHaveProperty("output");
    // Allowed fields present.
    expect(sanitized.decisionId).toBeDefined();
    expect(sanitized.taskId).toBe("task-1");
    expect(sanitized.policyVersion).toBe("wave8-adaptive-routing:v1");
  });

  it("records the correct pattern for an eligible profile", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [makeCandidate()];
    const decision = engine.decide({
      profile: makeProfile({
        effort: "HIGH",
        patternEligibility: ["CASCADE", "SINGLE"],
      }),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 0.75,
    });
    expect(decision.record.pattern).toBe("CASCADE");
  });

  it("downgrades CRITIQUE to CASCADE when parallel execution is disabled", () => {
    const { engine } = setup({
      "local-llama:llama-3.1-8b": { SCRIPT_GENERATION: "QUALIFIED" },
    });
    const candidates = [makeCandidate()];
    const decision = engine.decide({
      profile: makeProfile({
        effort: "MAX",
        patternEligibility: ["CRITIQUE"],
        allowParallelExecution: false,
      }),
      candidates,
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 1.0,
    });
    expect(decision.record.pattern).toBe("CASCADE");
  });
});
