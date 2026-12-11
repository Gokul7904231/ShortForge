import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";

describe("Render stall remediation: singleton runtime boot & LocalRenderAdapter timeout", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as any).__FACTORYOS_CONTROLLER_INSTANCE__;
    delete (globalThis as any).__FACTORYOS_CONTROLLER_BOOT_PROMISE__;
    delete process.env.FACTORYOS_AUTONOMOUS_SWARM;
  });

  it("getFactoryOSController deduplicates concurrent boots and disables autoStartSwarm by default", async () => {
    let capturedConfig: any = null;
    let bootCount = 0;
    let resolveBoot!: () => void;

    vi.doMock("@/factoryos/core/controller/AutonomousFactoryController", () => ({
      AutonomousFactoryController: class MockController {
        constructor(cfg: any) {
          capturedConfig = cfg;
        }
        async boot() {
          bootCount++;
          await new Promise<void>((res) => {
            resolveBoot = res;
          });
        }
      },
    }));

    const { getFactoryOSController } = await import("../../lib/overseer/factoryos-runtime");
    const p1 = getFactoryOSController();
    const p2 = getFactoryOSController();
    await new Promise((r) => setTimeout(r, 10));
    resolveBoot();

    const [c1, c2] = await Promise.all([p1, p2]);
    expect(c1).toBe(c2);
    expect(bootCount).toBe(1);
    expect(capturedConfig?.autoStartSwarm).toBe(false);
  });

  it("LocalRenderAdapter.render rejects cleanly on timeout and kills hung child process", async () => {
    const killSpy = vi.fn();
    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = new EventEmitter() as any;
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.stdin = { write: vi.fn(), end: vi.fn() };
        child.kill = killSpy;
        return child;
      }),
    }));

    const { LocalRenderAdapter } = await import("../core/render/LocalRenderAdapter");
    const adapter = new LocalRenderAdapter();

    await expect(
      adapter.render(
        {
          jobId: "timeout-test",
          topic: "Timeout Test",
          scenes: [],
        } as any,
        "run-timeout-test",
        undefined,
        50,
      ),
    ).rejects.toThrow(/timed out after 50ms/i);

    expect(killSpy).toHaveBeenCalledWith("SIGKILL");
  });
});
