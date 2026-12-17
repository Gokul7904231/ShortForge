import { describe, it, expect } from "vitest";
import { getFactoryOSController } from "../../lib/overseer/factoryos-runtime";

describe("Repro mission hang after F01", () => {
  it("runs startMission with local F01 service", async () => {
    process.env.FLOOR01_SERVICE_URL = "http://127.0.0.1:8101";
    process.env.FLOOR01_SERVICE_API_KEY = "local-f01-dev-key";
    console.error("[REPRO] 1. calling getFactoryOSController");
    const controller = await getFactoryOSController();
    controller.eventBus.subscribe("*", (e: any) => {
      console.error("[REPRO EVT]", e.topic, e.payload?.taskId || e.payload?.floorId || "");
    });
    console.error("[REPRO] 2. got controller, preparing command");
    const prepared = controller.overseer.prepareEconomicCommand({
      command: "Generate Video: India Quiz",
      missionId: "mis_repro_hang_1",
      mode: "autonomous",
    });
    console.error("[REPRO] 3. calling startMission");
    await controller.startMission(
      {
        missionId: "mis_repro_hang_1",
        goal: "Generate Video: India Quiz",
        objective: "Execute 6-Floor DAG for Job job_repro_hang_1",
        owner: "usr_repro",
        scope: {
          jobId: "job_repro_hang_1",
          missionId: "mis_repro_hang_1",
          tier: "BASIC",
          userId: "usr_repro",
          topic: "India Quiz",
          renderProfile: "FAST_QUIZ",
          contentType: "QUIZ_SHORTS",
          overseerCommandId: prepared.overseerCommandId,
        },
      },
      prepared,
    );
    console.error("[REPRO] 4. startMission returned, waiting 15s for DAG");
    await new Promise((r) => setTimeout(r, 15000));
    console.error("[REPRO] 5. done waiting");
    expect(true).toBe(true);
  });
});
