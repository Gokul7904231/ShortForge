import { describe, expect, it } from "vitest";
import {
  validateTaskProfile,
  taskProfileSchema,
  type TaskProfile,
} from "../../../factoryos/core/routing/TaskProfileContracts";
import {
  validateRoutingPolicy,
  DEFAULT_ADAPTIVE_ROUTING_POLICY,
} from "../../../factoryos/core/routing/RoutingPolicy";
import { DEFAULT_HEALTH_LEDGER_CONFIG } from "../../../factoryos/core/routing/ProviderHealthLedger";

describe("Wave 8.1 TaskProfileContracts", () => {
  it("accepts a minimal valid profile and fills safe defaults", () => {
    const result = validateTaskProfile({ taskId: "t1" });
    expect(result.valid).toBe(true);
    const profile = result.profile!;
    expect(profile.taskId).toBe("t1");
    expect(profile.category).toBe("STRUCTURED_JSON_GENERATION");
    expect(profile.criticality).toBe("MEDIUM");
    expect(profile.effort).toBe("STANDARD");
    expect(profile.hard.dataClassification).toBe("PUBLIC");
    expect(profile.hard.allowExternalProviders).toBe(true);
    expect(profile.patternEligibility).toEqual([]);
    expect(profile.allowParallelExecution).toBe(false);
  });

  it("propagates all fields when provided", () => {
    const result = validateTaskProfile({
      taskId: "t2",
      category: "SCRIPT_GENERATION",
      criticality: "HIGH",
      effort: "MAX",
      outputFormat: "JSON",
      hard: {
        dataClassification: "CONFIDENTIAL",
        maxCostUsd: 0.5,
        maxTotalTokens: 64000,
        deadlineMs: 300000,
        requiredCapabilities: ["TEXT_REASONING"],
        allowExternalProviders: false,
      },
      soft: {
        preferLocal: true,
        preferredProviders: ["local-llama"],
        targetLatencyMs: 5000,
      },
      patternEligibility: ["CASCADE"],
      allowParallelExecution: true,
    });
    expect(result.valid).toBe(true);
    const p = result.profile!;
    expect(p.hard.dataClassification).toBe("CONFIDENTIAL");
    expect(p.hard.allowExternalProviders).toBe(false);
    expect(p.allowParallelExecution).toBe(true);
    expect(p.hard.requiredCapabilities).toContain("TEXT_REASONING");
  });

  it("fails closed on invalid taskId (too short)", () => {
    const result = validateTaskProfile({ taskId: "" });
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.profile).toBeUndefined();
  });

  it("fails closed on unknown category", () => {
    const result = validateTaskProfile({
      taskId: "t3",
      category: "BOGUS",
    } as never);
    expect(result.valid).toBe(false);
  });

  it("fails closed on maxOutputTokens > maxTotalTokens invariant", () => {
    const result = validateTaskProfile({
      taskId: "t4",
      maxOutputTokens: 100,
      hard: { maxTotalTokens: 50 },
    } as never);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("minContextTokens"))).toBe(false);
  });

  it("fails closed on CRITIQUE patternEligibility without parallel execution", () => {
    const result = validateTaskProfile({
      taskId: "t5",
      patternEligibility: ["CRITIQUE"],
      allowParallelExecution: false,
    } as never);
    expect(result.valid).toBe(false);
  });

  it("allows CRITIQUE patternEligibility when parallel execution enabled", () => {
    const result = validateTaskProfile({
      taskId: "t6",
      patternEligibility: ["CRITIQUE"],
      allowParallelExecution: true,
    });
    expect(result.valid).toBe(true);
  });

  it("fails closed on maxAttempts < maxStages + 1", () => {
    const result = validateTaskProfile({
      taskId: "t7",
      escalation: { maxStages: 3, maxAttempts: 3 },
    } as never);
    expect(result.valid).toBe(false);
  });

  it("canonicalJson produces deterministic output", async () => {
    const a = taskProfileSchema.parse({ taskId: "x", category: "CODE_GENERATION" });
    const b = taskProfileSchema.parse({ taskId: "x", category: "CODE_GENERATION" });
    const { canonicalJson } = await import("../../../factoryos/core/routing/TaskProfileContracts");
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });
});

describe("Wave 8.1 RoutingPolicy validation", () => {
  it("validates the default policy", () => {
    const result = validateRoutingPolicy(DEFAULT_ADAPTIVE_ROUTING_POLICY);
    expect(result.valid).toBe(true);
    expect(result.policy).toBeDefined();
  });

  it("rejects negative weights", () => {
    const result = validateRoutingPolicy({
      ...DEFAULT_ADAPTIVE_ROUTING_POLICY,
      weights: { ...DEFAULT_ADAPTIVE_ROUTING_POLICY.weights, quality: -1 },
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("quality"))).toBe(true);
  });

  it("rejects zero-sum weights", () => {
    const result = validateRoutingPolicy({
      ...DEFAULT_ADAPTIVE_ROUTING_POLICY,
      weights: { quality: 0, reliability: 0, latency: 0, cost: 0, locality: 0 },
    });
    expect(result.valid).toBe(false);
  });
});

describe("Wave 8 constants", () => {
  it("DEFAULT_HEALTH_LEDGER_CONFIG matches Wave 8 spec", () => {
    expect(DEFAULT_HEALTH_LEDGER_CONFIG.failureThreshold).toBe(5);
    expect(DEFAULT_HEALTH_LEDGER_CONFIG.baseCooldownMs).toBe(30_000);
    expect(DEFAULT_HEALTH_LEDGER_CONFIG.maxCooldownMs).toBe(300_000);
    expect(DEFAULT_HEALTH_LEDGER_CONFIG.minRecoveryObservations).toBe(2);
    expect(DEFAULT_HEALTH_LEDGER_CONFIG.unhealthyErrorRate).toBe(0.85);
  });
});
