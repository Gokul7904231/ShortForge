import { describe, it, expect } from "vitest";
import { TaskDAGExecutor, TaskDAGPlanner } from "../core/overseer/TaskDAGPlanner";

describe("DAG executor progress reporting", () => {
  it("reports every settled node so the UI can show real percent", async () => {
    const planner = new TaskDAGPlanner();
    const nodes: any[] = [
      { taskId: "task_f01", requiredAgentType: "TOOL", dependencies: [] },
      { taskId: "task_f06", requiredAgentType: "TOOL", dependencies: ["task_f01"] },
      { taskId: "task_f07", requiredAgentType: "TOOL", dependencies: ["task_f06"] },
    ].map((n) => ({
      name: n.taskId,
      description: n.taskId,
      payload: {},
      status: "PENDING",
      attemptCount: 0,
      maxAttempts: 1,
      ...n,
    }));

    const dag = planner.createDAG("goal_progress", nodes);
    const seen: Array<[number, number]> = [];

    const executor = new TaskDAGExecutor();
    const result = await executor.executeDAG(
      dag,
      { TOOL: async () => ({ ok: true }) },
      { onProgress: (completed, total) => seen.push([completed, total]) },
    );

    expect(result.status).toBe("COMPLETED");
    expect(seen[0]).toEqual([0, 3]);
    expect(seen[seen.length - 1]).toEqual([3, 3]);
    // Never regresses, so a poller can render a monotonic bar.
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i][0]).toBeGreaterThanOrEqual(seen[i - 1][0]);
    }
  });
});
