import { describe, expect, it, vi } from "vitest";
import { ComputeRouter } from "../core/compute/router/ComputeRouter";
import { RenderArtifactVerifier } from "../core/fabric/verification/RenderArtifactVerifier";
import { TaskDAGExecutor, TaskNode } from "../core/overseer/TaskDAGPlanner";

describe("ComputeRouter physical verification retry classification", () => {
  it("marks deterministic F06 physical verification rejection as retryable=false so TaskDAGExecutor never burns attempt 2", async () => {
    const verifySpy = vi.spyOn(RenderArtifactVerifier.prototype, "verify").mockResolvedValue({
      status: "FAIL",
      failureReason: "G12 safe-area violation at t=0.20s (y=1600, x=257): detected high-contrast overlay pixels in restricted band.",
    } as any);

    try {
      const provider: any = {
        id: "provider_local_render",
        type: "LOCAL",
        isAvailable: vi.fn().mockResolvedValue(true),
        getHealth: vi.fn().mockResolvedValue({ state: "HEALTHY", healthy: true }),
        getCapability: vi.fn().mockResolvedValue({
          supportedWorkloads: ["RENDER"],
          gpuAvailable: false,
          maxConcurrentJobs: 10,
          currentLoad: 0,
        }),
        executeJob: vi.fn().mockResolvedValue({
          jobId: "job_g12_fail",
          status: "COMPLETED",
          outputArtifacts: [{ uri: "C:/dev/ShortForge/data/renders/fake.mp4", kind: "VIDEO", sha256: "0".repeat(64), byteLength: 100 }],
        }),
      };

      const router = new ComputeRouter({
        allowedProviders: ["LOCAL"],
        preferredOrder: ["LOCAL"],
        failoverAllowed: true,
        maxRetries: 1,
      } as any);
      router.registerProvider(provider);

      const job: any = {
        jobId: "job_g12_fail",
        workloadType: "RENDER",
        requirements: { gpuRequired: false, cpuCores: 1, memoryMb: 512 },
        manifest: { width: 1080, height: 1920, fps: 30, estimatedDurationSeconds: 10 },
      };

      let caught: any;
      try {
        await router.dispatchWithFailover(job);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeDefined();
      expect(caught.message).toContain("G12 safe-area violation");
      expect(caught.retryable).toBe(false);

      const node: TaskNode = {
        taskId: "task_f06_rendering",
        description: "Render",
        requiredAgentType: "FLOOR_RENDERING",
        dependencies: [],
        status: "PENDING",
        attemptCount: 0,
        maxAttempts: 2,
        payload: {},
      };
      const dag: any = { dagId: "dag_g12", goalId: "run_g12", nodes: [node], status: "PENDING", createdAt: new Date().toISOString() };
      const dagExec = new TaskDAGExecutor({
        saveDAG: vi.fn().mockResolvedValue(undefined),
        updateTaskNode: vi.fn().mockResolvedValue(undefined),
        getDAG: vi.fn().mockResolvedValue(dag),
      } as any);

      const renderFn = vi.fn(async () => {
        throw caught;
      });
      const completed = await dagExec.executeDAG(dag, { FLOOR_RENDERING: renderFn });
      expect(completed.status).toBe("FAILED");
      expect(renderFn).toHaveBeenCalledTimes(1);
    } finally {
      verifySpy.mockRestore();
    }
  });
});
