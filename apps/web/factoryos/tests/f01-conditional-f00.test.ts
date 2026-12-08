import { describe, it, expect, vi, beforeEach } from "vitest";

const executeMock = vi.fn().mockResolvedValue({
  floor_id: "floor01_strategy",
  handoff_status: "VALIDATED",
  plan_id: "plan_1",
});

vi.mock("../core/bridge/Floor01RuntimeAdapter", async () => {
  const actual = await vi.importActual<typeof import("../core/bridge/Floor01RuntimeAdapter")>(
    "../core/bridge/Floor01RuntimeAdapter",
  );
  return {
    ...actual,
    Floor01RuntimeAdapter: class extends actual.Floor01RuntimeAdapter {
      execute = executeMock;
    },
  };
});

import { OverseerControlPlane } from "../core/overseer/OverseerControlPlane";

function makeOverseer() {
  const eventBus = { publish: vi.fn().mockResolvedValue(undefined), subscribe: vi.fn() } as any;
  const worldState = { updateFloorStatus: vi.fn(), registerWorker: vi.fn() } as any;
  return new OverseerControlPlane(
    null as any,
    null as any,
    null as any,
    null as any,
    eventBus,
    worldState,
  ) as any;
}

describe("FLOOR_STRATEGY with conditional Floor 0", () => {
  beforeEach(() => {
    executeMock.mockClear();
  });

  it("executes Floor01RuntimeAdapter when task_f00_analyst was conditionally omitted from DAG", async () => {
    const overseer = makeOverseer();
    const executors = overseer.getTaskExecutorsForFloors("mis_test_no_f0", "run_test_no_f0");

    const result = await executors.FLOOR_STRATEGY({
      taskId: "task_f01_strategy",
      dependencies: [],
      dependencyOutputs: {},
      payload: { command: "Generate Video: 5 amazing facts about neutron stars" },
    });

    expect(result.status).toBe("OK");
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(executeMock.mock.calls[0][0].topic_query).toBe(
      "Generate Video: 5 amazing facts about neutron stars",
    );
  });

  it("still fails closed with F01_UPSTREAM_RESEARCH_MISSING when task_f00_analyst was a dependency but produced no passport", async () => {
    const overseer = makeOverseer();
    const executors = overseer.getTaskExecutorsForFloors("mis_test_with_f0", "run_test_with_f0");

    await expect(
      executors.FLOOR_STRATEGY({
        taskId: "task_f01_strategy",
        dependencies: ["task_f00_analyst"],
        dependencyOutputs: {},
        payload: { command: "Research neutron stars" },
      }),
    ).rejects.toThrow("F01_UPSTREAM_RESEARCH_MISSING");
  });
});
