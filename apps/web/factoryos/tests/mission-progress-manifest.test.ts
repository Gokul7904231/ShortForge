import { describe, it, expect } from "vitest";
import { MissionManager } from "../core/missions/MissionManager";
import { InMemoryMissionRepository } from "../core/database/InMemoryDatabase";
import { readJobManifest, saveJobManifest } from "../../lib/jobs-history";

describe("mission progress reaches the job manifest", () => {
  it("writes real percent progress so /api/job-status stops returning null", async () => {
    const jobId = "job_progress_manifest";
    await saveJobManifest(jobId, { userId: "u1", status: "queued" } as any);

    const manager = new MissionManager(new InMemoryMissionRepository());
    const mission = await manager.createMission({
      goal: "Generate Video: progress",
      objective: "Write real per-floor progress to the job manifest",
      priority: 1,
      budget: { maxTokens: 1000, maxCostUsd: 0.1 },
      scope: { jobId } as any,
    });

    await manager.updateProgress(mission.missionId, 0, 4);
    expect((await readJobManifest(jobId))?.progress).toBe(0);

    await manager.updateProgress(mission.missionId, 1);
    expect((await readJobManifest(jobId))?.progress).toBe(25);

    await manager.updateProgress(mission.missionId, 3);
    expect((await readJobManifest(jobId))?.progress).toBe(100);
  });

  it("does not fail the mission when the manifest write fails", async () => {
    const manager = new MissionManager(new InMemoryMissionRepository());
    const mission = await manager.createMission({
      goal: "Generate Video: no scope",
      objective: "No job id in scope",
      priority: 1,
      budget: { maxTokens: 1000, maxCostUsd: 0.1 },
    });

    const updated = await manager.updateProgress(mission.missionId, 1, 2);
    expect(updated.progress.percentComplete).toBe(50);
  });
});
