import { describe, it, expect } from "vitest";
import "@/ai/providers/google";
import "@/ai/providers/groq";
import "@/ai/providers/openrouter";
import "@/ai/providers/zai";
import { AIProviderRegistry } from "@/ai/capability-registry";
import { IntelligentRouter } from "@/ai/intelligent-router";

describe("CLASSIFICATION capability registration", () => {
  it("declares CLASSIFICATION capability on core text providers and models", async () => {
    for (const id of ["google", "groq", "openrouter", "zai"]) {
      const plugin = AIProviderRegistry.getPlugin(id);
      expect(plugin).toBeDefined();
      expect(plugin!.manifest.capabilities).toContain("CLASSIFICATION");
    }

    const google = AIProviderRegistry.getPlugin("google")!;
    const models = await google.discoverModels();
    expect(models.some((m) => m.capabilities.includes("CLASSIFICATION"))).toBe(true);
  });

  it("resolves CLASSIFICATION candidates in IntelligentRouter", () => {
    const candidates = IntelligentRouter.getCandidatesSorted({
      capability: "CLASSIFICATION",
      subtask: "decision_batch",
    });
    expect(candidates.length).toBeGreaterThan(0);
  });
});
