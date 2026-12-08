import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { AutonomousFactoryController } from "../core/controller/AutonomousFactoryController";
import { ComputeGateway } from "../core/compute/gateway/ComputeGateway";
import { TreasuryService, InMemoryTreasuryLedger, TreasuryKernel, TreasuryPriceRegistry } from "../core/treasury";

describe("AutonomousFactoryController.boot() Treasury Idempotency", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.NODE_ENV = "production";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("reuses the canonical TreasuryService across concurrent/repeated boots while still rejecting rogue replacement", async () => {
    const c1 = new AutonomousFactoryController({ storageType: "memory", treasuryRequired: true });
    const c2 = new AutonomousFactoryController({ storageType: "memory", treasuryRequired: true });

    // Concurrent boot on c1 + separate boot on c2 must not throw "Treasury service is already bound"
    await Promise.all([c1.boot(), c1.boot(), c2.boot()]);

    const boundTreasury = ComputeGateway.getInstance().getTreasury();
    expect(boundTreasury).toBeDefined();

    // Fail-closed: a rogue caller still cannot replace the bound TreasuryService in production
    const rogue = new TreasuryService(new TreasuryKernel(new InMemoryTreasuryLedger(), new TreasuryPriceRegistry()));
    expect(() => ComputeGateway.getInstance().bindTreasury(rogue, true)).toThrow(
      /Treasury service is already bound/i,
    );

    await c1.shutdown?.().catch(() => {});
    await c2.shutdown?.().catch(() => {});
  });
});
