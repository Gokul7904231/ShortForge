import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { DEFAULT_COMPUTE_POLICY } from "../core/compute/contracts/ComputeContracts";
import { ComputeGateway } from "../core/compute/gateway/ComputeGateway";

describe("Legacy Routing Correctness: InstaBox + Local default policy & legacy provider gating", () => {
  const originalLegacyFlag = process.env.ENABLE_LEGACY_PROVIDERS;

  beforeEach(() => {
    delete process.env.ENABLE_LEGACY_PROVIDERS;
    vi.resetModules();
  });

  afterEach(() => {
    if (originalLegacyFlag !== undefined) {
      process.env.ENABLE_LEGACY_PROVIDERS = originalLegacyFlag;
    } else {
      delete process.env.ENABLE_LEGACY_PROVIDERS;
    }
  });

  it("restricts DEFAULT_COMPUTE_POLICY allowedProviders and preferredOrder to INSTABOX and LOCAL", () => {
    expect(DEFAULT_COMPUTE_POLICY.allowedProviders).toEqual(["INSTABOX", "LOCAL"]);
    expect(DEFAULT_COMPUTE_POLICY.preferredOrder).toEqual(["INSTABOX", "LOCAL"]);
    for (const legacy of ["KAGGLE", "DAYTONA", "INSTAVM", "LIGHTNING"]) {
      expect(DEFAULT_COMPUTE_POLICY.allowedProviders).not.toContain(legacy);
      expect(DEFAULT_COMPUTE_POLICY.preferredOrder).not.toContain(legacy);
    }
  });

  it("does not register legacy providers in ComputeGateway pool when ENABLE_LEGACY_PROVIDERS is unset", async () => {
    const gateway = ComputeGateway.resetInstanceForTesting();
    const snapshot = await gateway.getPool().snapshot();
    const workerIds = snapshot.map((s) => s.workerId);

    expect(workerIds.some((id) => id.startsWith("instabox-"))).toBe(true);
    expect(workerIds.some((id) => id.toLowerCase().includes("daytona"))).toBe(false);
    expect(workerIds.some((id) => id.toLowerCase().includes("instavm"))).toBe(false);
    expect(workerIds.some((id) => id.toLowerCase().includes("kaggle"))).toBe(false);
  });

  it("does not register legacy adapters in sandboxRegistry when ENABLE_LEGACY_PROVIDERS is unset", async () => {
    const { sandboxRegistry } = await import("../core/compute/sandboxes");
    expect(sandboxRegistry.get("DAYTONA")).toBeUndefined();
    expect(sandboxRegistry.get("INSTAVM")).toBeUndefined();
    expect(sandboxRegistry.get("GITHUB_CODESAPCES")).toBeUndefined();
    expect(sandboxRegistry.get("CODESANDBOX")).toBeUndefined();
  });
});
