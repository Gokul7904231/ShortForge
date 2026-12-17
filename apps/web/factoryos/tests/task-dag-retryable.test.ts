import { describe, expect, it, vi } from "vitest";
import { TaskDAGExecutor, TaskNode } from "../core/overseer/TaskDAGPlanner";

function makeRepo(dag: any) {
  return {
    saveDAG: vi.fn().mockResolvedValue(undefined),
    updateTaskNode: vi.fn().mockResolvedValue(undefined),
    getDAG: vi.fn().mockResolvedValue(dag),
  } as any;
}

describe("TaskDAGExecutor retryable handling", () => {
  it("never retries when error has retryable=false", async () => {
    const node: TaskNode = {
      taskId: "task_f01_strategy",
      description: "Run F01",
      requiredAgentType: "FLOOR_STRATEGY",
      dependencies: [],
      status: "PENDING",
      attemptCount: 0,
      maxAttempts: 3,
      payload: {},
    };
    const dag = {
      dagId: "dag_1",
      goalId: "run_1",
      nodes: [node],
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };
    const eventBus = { publish: vi.fn().mockResolvedValue(undefined) } as any;
    const executor = new TaskDAGExecutor(makeRepo(dag), eventBus);

    const fn = vi.fn(async () => {
      const err = new Error("DuplicateTopic") as Error & { retryable?: boolean };
      err.retryable = false;
      throw err;
    });

    const result = await executor.executeDAG(dag, { FLOOR_STRATEGY: fn });
    expect(result.status).toBe("FAILED");
    expect(fn).toHaveBeenCalledTimes(1);
    expect(eventBus.publish).toHaveBeenCalledWith(
      "TASK_FAILED",
      expect.objectContaining({ taskId: "task_f01_strategy", attempt: 1 }),
      expect.any(Object),
    );
    expect(eventBus.publish).not.toHaveBeenCalledWith(
      "TASK_RETRYING",
      expect.anything(),
      expect.anything(),
    );
  });

  it("retries up to maxAttempts when error has retryable=true", async () => {
    const node: TaskNode = {
      taskId: "task_f01_strategy",
      description: "Run F01",
      requiredAgentType: "FLOOR_STRATEGY",
      dependencies: [],
      status: "PENDING",
      attemptCount: 0,
      maxAttempts: 2,
      payload: {},
    };
    const dag = {
      dagId: "dag_2",
      goalId: "run_2",
      nodes: [node],
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };
    const eventBus = { publish: vi.fn().mockResolvedValue(undefined) } as any;
    const executor = new TaskDAGExecutor(makeRepo(dag), eventBus);

    let calls = 0;
    const fn = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        const err = new Error("LowConfidence") as Error & { retryable?: boolean };
        err.retryable = true;
        throw err;
      }
      return { status: "OK" };
    });

    const result = await executor.executeDAG(dag, { FLOOR_STRATEGY: fn });
    expect(result.status).toBe("COMPLETED");
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
