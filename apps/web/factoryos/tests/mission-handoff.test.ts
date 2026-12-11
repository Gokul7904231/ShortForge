import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const ORIGINAL_ENV = { ...process.env };

describe("mission hand-off", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
  });

  it("claims a queued mission exactly once", async () => {
    const { enqueueMission, claimMissionRequest, finishMissionRequest } = await import(
      "../../lib/mission-queue"
    );

    await enqueueMission({ jobId: "job_claim_once", missionId: "mis_claim_once" });
    const first = await claimMissionRequest("job_claim_once", "box1");
    const second = await claimMissionRequest("job_claim_once", "box2");

    expect(first?.status).toBe("claimed");
    expect(first?.attempts).toBe(1);
    expect(second).toBeNull();

    await finishMissionRequest("job_claim_once", "completed");
    const { readMissionRequest } = await import("../../lib/mission-queue");
    expect((await readMissionRequest("job_claim_once"))?.status).toBe("completed");
  });

  it("wake fails closed without an API key", async () => {
    delete process.env.INSTABOX_API_KEY;
    const { wakeMachine } = await import("../../lib/instabox/wake");
    const result = await wakeMachine("box1");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("INSTABOX_API_KEY");
  });

  it("wake honours a machine cooldown instead of pretending success", async () => {
    process.env.INSTABOX_API_KEY = "ibk_test";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: { code: "machine_cooldown", message: "cooling down", cooldownUntil: "2026-12-11T10:00:00Z" },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { wakeMachine } = await import("../../lib/instabox/wake");
    const result = await wakeMachine("box2");

    expect(result.ok).toBe(false);
    expect(result.cooldownUntil).toBe("2026-12-11T10:00:00Z");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.instabox.sh/v1/machines/box2/wake",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("hand-off fails closed with a clear reason when the orchestrator is unreachable", async () => {
    process.env.ORCHESTRATOR_URL = "https://orchestrator.invalid";
    process.env.MISSION_INTAKE_SECRET = "test-secret";
    delete process.env.INSTABOX_ORCHESTRATOR_MACHINE;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(Object.assign(new Error("connect ECONNREFUSED"), { name: "TypeError" })),
    );

    const { handOffMission } = await import("../../lib/generate-video-mission");
    const result = await handOffMission("job_unreachable");

    expect(result.ok).toBe(false);
    expect(result.mode).toBe("dispatch");
    expect(result.reason).toContain("ECONNREFUSED");
  });
});
