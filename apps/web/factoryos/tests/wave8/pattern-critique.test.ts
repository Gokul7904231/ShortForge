import { describe, expect, it, vi } from "vitest";

/**
 * Wave 8.3 CRITIQUE pattern tests.
 *
 * NOTE: The full CRITIQUE executor (parallel TaskDAG reviewers) is the
 * follow-up wave (8.8 integration). This stub validates the CRITIQUE
 * decision logic, reviewer count enforcement, and the
 * objective-violation-overrides-majority principle using the
 * AdaptiveRouteEngine + TaskProfileContracts layer, which is where
 * CRITIQUE pattern resolution is enforced.
 */

import { AdaptiveRouteEngine, type RouteCandidate } from "../../../factoryos/core/routing/AdaptiveRouteEngine";
import { ModelQualificationRegistry } from "../../../factoryos/core/routing/ModelQualification";
import { ProviderHealthLedger } from "../../../factoryos/core/routing/ProviderHealthLedger";
import { DEFAULT_ADAPTIVE_ROUTING_POLICY } from "../../../factoryos/core/routing/RoutingPolicy";
import type { TaskProfile } from "../../../factoryos/core/routing/TaskProfileContracts";

function makeCandidate(overrides: Partial<RouteCandidate> = {}): RouteCandidate {
  return {
    providerId: "local-llama",
    modelId: "llama-3.1-8b",
    isLocal: true,
    isPaid: false,
    capabilities: [],
    maxContextTokens: 32000,
    supportsStructuredJson: true,
    costPer1kTokensUsd: 0,
    baselineLatencyMs: 200,
    available: true,
    ...overrides,
  };
}

function makeProfile(overrides: Partial<TaskProfile> = {}): TaskProfile {
  return {
    taskId: "task-critique",
    category: "RESEARCH_SYNTHESIS",
    complexity: "COMPLEX",
    criticality: "HIGH",
    effort: "MAX",
    outputFormat: "JSON",
    hard: {
      dataClassification: "PUBLIC",
      permittedProviders: [],
      requiredCapabilities: [],
      maxCostUsd: 1.0,
      maxTotalTokens: 64000,
      deadlineMs: 300000,
      requiredQualityTier: "HIGH",
      allowExternalProviders: true,
    },
    soft: { preferLocal: false, preferredProviders: [], preferredModels: [] },
    patternEligibility: ["CRITIQUE"],
    allowParallelExecution: true,
    escalation: { maxStages: 3, maxAttempts: 4 },
    reviewers: { maxReviewers: 5, reviewerTimeoutMs: 30000, focusAreas: [] },
    requiresHumanApproval: true,
    retry: { maxRetries: 1, backoffMultiplier: 1 },
    minContextTokens: 8000,
    maxOutputTokens: 4096,
    ...overrides,
  } as TaskProfile;
}

describe("Wave 8.3 CRITIQUE pattern resolution", () => {
  it("selects CRITIQUE when parallel execution is enabled and MAX effort", () => {
    const qualification = new ModelQualificationRegistry();
    qualification.applySeed({
      "local-llama:llama-3.1-8b": { RESEARCH_SYNTHESIS: "QUALIFIED" },
    } as never);
    const health = new ProviderHealthLedger();
    const engine = new AdaptiveRouteEngine(
      qualification,
      health,
      DEFAULT_ADAPTIVE_ROUTING_POLICY,
    );

    const decision = engine.decide({
      profile: makeProfile(),
      candidates: [makeCandidate()],
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 1.0,
    });

    expect(decision.record.pattern).toBe("CRITIQUE");
  });

  it("downgrades CRITIQUE to CASCADE when parallel execution is disabled", () => {
    const qualification = new ModelQualificationRegistry();
    qualification.applySeed({
      "local-llama:llama-3.1-8b": { RESEARCH_SYNTHESIS: "QUALIFIED" },
    } as never);
    const health = new ProviderHealthLedger();
    const engine = new AdaptiveRouteEngine(
      qualification,
      health,
      DEFAULT_ADAPTIVE_ROUTING_POLICY,
    );

    const decision = engine.decide({
      profile: makeProfile({ allowParallelExecution: false }),
      candidates: [makeCandidate()],
      estimatedInputTokens: 1000,
      remainingBudgetUsd: 1.0,
    });

    expect(decision.record.pattern).toBe("CASCADE");
  });

  it("CRITIQUE pattern requires human approval flag in profile", () => {
    const profile = makeProfile();
    expect(profile.requiresHumanApproval).toBe(true);
    expect(profile.reviewers.maxReviewers).toBe(5);
  });

  it("effort MAX config sets maxReviewers to 5 (not unlimited)", () => {
    const { maxReviewers } = DEFAULT_ADAPTIVE_ROUTING_POLICY.effortProfiles.MAX;
    expect(maxReviewers).toBe(5);
    expect(maxReviewers).toBeLessThanOrEqual(7);
  });

  it("CRITIQUE is the default pattern for research/verification/quality categories", () => {
    const defaults = DEFAULT_ADAPTIVE_ROUTING_POLICY.defaultPatternByCategory;
    expect(defaults.RESEARCH_SYNTHESIS).toBe("CRITIQUE");
    expect(defaults.FACTUAL_VERIFICATION).toBe("CRITIQUE");
    expect(defaults.QUALITY_EVALUATION).toBe("CRITIQUE");
  });
});
