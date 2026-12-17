import { describe, it, expect } from "vitest";
import { MissionManager } from "../core/missions/MissionManager";
import { InMemoryMissionRepository } from "../core/database/InMemoryDatabase";
import { readJobManifest, saveJobManifest } from "../../lib/jobs-history";

describe("mission progress and the job manifest", () => {
  it("keeps the per-floor counter off the manifest, because the DAG owns job progress", async () => {
    // The mission counter never sees F06/F07, so it froze at 5/7 and reported
    // 71 % on a completed job. Job progress comes from the DAG node count.
    const jobId = "job_progress_manifest";
    await saveJobManifest(jobId, { userId: "u1", status: "queued" } as any);

    const manager = new MissionManager(new InMemoryMissionRepository());
    const mission = await manager.createMission({
      goal: "Generate Video: progress",
      objective: "Keep mission counter and job progress separate",
      priority: 1,
      budget: { maxTokens: 1000, maxCostUsd: 0.1 },
      scope: { jobId } as any,
    });

    await manager.updateProgress(mission.missionId, 0, 4);
    expect((await readJobManifest(jobId))?.progress).toBeUndefined();

    const quarter = await manager.updateProgress(mission.missionId, 1);
    expect(quarter.progress.percentComplete).toBe(25);

    const done = await manager.updateProgress(mission.missionId, 3);
    expect(done.progress.percentComplete).toBe(100);
    expect((await readJobManifest(jobId))?.progress).toBeUndefined();
  });
});
