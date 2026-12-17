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
import { ResearchRuntime } from "../core/research/ResearchRuntime";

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

  it("executes ResearchRuntime + Floor01RuntimeAdapter when task_f00_analyst was conditionally omitted from DAG", async () => {
    const spy = vi.spyOn(ResearchRuntime.prototype, "executeResearchLoop").mockResolvedValueOnce({
      analystReport: {
        topic: "5 amazing facts about neutron stars",
        keyFindings: ["Neutron stars are ultra-dense stellar remnants."],
        hookIntelligence: { recommendedHook: "A sugar cube weighs a billion tons!", hookArchetype: "curiosity" },
        passport: {
          passportId: "pass_1",
          missionId: "mis_test_no_f0",
          question: "5 amazing facts about neutron stars",
          confidence: 0.9,
          sources: [{ sourceId: "src_1", title: "NASA", url: "https://nasa.gov", domain: "nasa.gov", credibilityScore: 0.9 }],
          claims: [
            {
              claimId: "clm_1",
              statement: "A sugar cube of neutron star weighs a billion tons.",
              verificationStatus: "VERIFIED",
              confidence: 0.9,
              supportingSources: ["src_1"],
            },
          ],
          unresolvedIssues: [],
          provenance: { reachProvider: "test", floorId: "floor00_analyst" },
        },
      } as any,
      receipt: { verified: true } as any,
      feedback: {} as any,
    });

    try {
      const overseer = makeOverseer();
      const executors = overseer.getTaskExecutorsForFloors("mis_test_no_f0", "run_test_no_f0");

      const result = await executors.FLOOR_STRATEGY({
        taskId: "task_f01_strategy",
        dependencies: [],
        dependencyOutputs: {},
        payload: { command: "Generate Video: 5 amazing facts about neutron stars" },
      });

      expect(result.status).toBe("OK");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0].researchContract?.engineId).toBe("quiz");
      expect(executeMock).toHaveBeenCalledTimes(1);
      expect(executeMock.mock.calls[0][0].research_context?.passport_id).toBe("pass_1");
    } finally {
      spy.mockRestore();
    }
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

  it("fails with INSUFFICIENT_RESEARCH_EVIDENCE (non-retryable) when Reach yields 0 sources instead of calling F01", async () => {
    const spy = vi.spyOn(ResearchRuntime.prototype, "executeResearchLoop").mockResolvedValueOnce({
      analystReport: {
        topic: "Obscure zero-source topic",
        keyFindings: [],
        hookIntelligence: { recommendedHook: "h", hookArchetype: "curiosity" },
        passport: {
          passportId: "pass_empty",
          missionId: "mis_empty",
          question: "q",
          confidence: 0,
          sources: [],
          claims: [],
          unresolvedIssues: ["no sources"],
          provenance: { reachProvider: "reach", floorId: "floor00_analyst" },
        },
      } as any,
      receipt: { verified: false } as any,
      feedback: { passed: false, sourceCount: 0, verifiedClaims: 0, passportConfidence: 0 } as any,
    });

    try {
      const overseer = makeOverseer();
      const executors = overseer.getTaskExecutorsForFloors("mis_empty", "run_empty");

      await expect(
        executors.FLOOR_STRATEGY({
          taskId: "task_f01_strategy",
          dependencies: [],
          dependencyOutputs: {},
          payload: { topic: "Obscure zero-source topic" },
        }),
      ).rejects.toMatchObject({
        message: expect.stringContaining("INSUFFICIENT_RESEARCH_EVIDENCE"),
        retryable: false,
      });
      expect(executeMock).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("re-runs ResearchRuntime on attempt 2 instead of resending identical cached passport", async () => {
    const makeReport = (passportId: string) => ({
      analystReport: {
        topic: "Retry research topic",
        keyFindings: ["finding"],
        hookIntelligence: { recommendedHook: "h", hookArchetype: "curiosity" },
        passport: {
          passportId,
          missionId: "mis_retry",
          question: "q",
          confidence: 0.9,
          sources: [{ sourceId: "s1", title: "S1", url: "https://example.com/" + passportId, domain: "example.com", credibilityScore: 0.9 }],
          claims: [{ claimId: "c1", statement: "fact", verificationStatus: "VERIFIED", confidence: 0.9, supportingSources: ["s1"] }],
          unresolvedIssues: [],
          provenance: { reachProvider: "reach", floorId: "floor00_analyst" },
        },
      } as any,
      receipt: { verified: true } as any,
      feedback: { passed: true, sourceCount: 1, verifiedClaims: 1, passportConfidence: 0.9 } as any,
    });

    const spy = vi
      .spyOn(ResearchRuntime.prototype, "executeResearchLoop")
      .mockResolvedValueOnce(makeReport("pass_attempt_1"))
      .mockResolvedValueOnce(makeReport("pass_attempt_2"));

    try {
      const overseer = makeOverseer();
      const executors = overseer.getTaskExecutorsForFloors("mis_retry", "run_retry");

      await executors.FLOOR_STRATEGY({
        taskId: "task_f01_strategy",
        attemptCount: 1,
        dependencies: [],
        dependencyOutputs: {},
        payload: { topic: "Retry research topic" },
      });
      await executors.FLOOR_STRATEGY({
        taskId: "task_f01_strategy",
        attemptCount: 2,
        dependencies: [],
        dependencyOutputs: {},
        payload: { topic: "Retry research topic" },
      });

      expect(spy).toHaveBeenCalledTimes(2);
      expect(executeMock).toHaveBeenCalledTimes(2);
      expect(executeMock.mock.calls[0][0].research_context?.passport_id).toBe("pass_attempt_1");
      expect(executeMock.mock.calls[1][0].research_context?.passport_id).toBe("pass_attempt_2");
      expect(executeMock.mock.calls[0][0].request_id).not.toBe(executeMock.mock.calls[1][0].request_id);
    } finally {
      spy.mockRestore();
    }
  });

  it("resolves identical researchContract with engineId for both FLOOR_ANALYST and FLOOR_STRATEGY when topic triggers needsResearch ('deep')", async () => {
    const scopeWithSpec = {
      topic: "Bioluminescent Deep Sea Wonders Quiz",
      contentEngine: "quiz",
      productionSpec: {
        engine: {
          engineId: "quiz",
          contracts: {
            research: {
              required: true,
              agentReachProfile: "engine:quiz",
              minSources: 2,
              queryTemplates: ["{topic} facts"],
              sourcePolicy: "authoritative",
            },
          },
        },
        configuration: {
          content: { audience: "curious_learners" },
        },
      },
    };

    const missionManager = {
      getMission: vi.fn().mockResolvedValue({ scope: scopeWithSpec }),
      updateProgress: vi.fn().mockResolvedValue(undefined),
    } as any;
    const eventBus = { publish: vi.fn().mockResolvedValue(undefined), subscribe: vi.fn() } as any;
    const worldState = { updateFloorStatus: vi.fn(), registerWorker: vi.fn() } as any;
    const overseer = new OverseerControlPlane(
      null as any,
      null as any,
      missionManager,
      null as any,
      eventBus,
      worldState,
    ) as any;

    const makeLoopResult = () => ({
      analystReport: {
        topic: "Bioluminescent Deep Sea Wonders Quiz",
        keyFindings: ["Luciferin oxidation produces marine bioluminescence."],
        hookIntelligence: { recommendedHook: "Deep sea glow!", hookArchetype: "curiosity" },
        passport: {
          passportId: "pass_deep_1",
          missionId: "mis_deep",
          question: "Bioluminescent Deep Sea Wonders Quiz",
          confidence: 0.9,
          sources: [{ sourceId: "src_1", title: "NOAA", url: "https://noaa.gov", domain: "noaa.gov", credibilityScore: 0.95 }],
          claims: [
            {
              claimId: "clm_1",
              statement: "Luciferin oxidation produces marine bioluminescence.",
              verificationStatus: "VERIFIED",
              confidence: 0.9,
              supportingSources: ["src_1"],
            },
          ],
          unresolvedIssues: [],
          provenance: { reachProvider: "reach", floorId: "floor00_analyst" },
        },
      } as any,
      receipt: { verified: true } as any,
      feedback: { passed: true, sourceCount: 1, verifiedClaims: 1, passportConfidence: 0.9 } as any,
    });

    const spy = vi
      .spyOn(ResearchRuntime.prototype, "executeResearchLoop")
      .mockResolvedValueOnce(makeLoopResult())
      .mockResolvedValueOnce(makeLoopResult());

    try {
      const executors = overseer.getTaskExecutorsForFloors("mis_deep", "run_deep");

      await executors.FLOOR_ANALYST({
        taskId: "task_f00_analyst",
        dependencies: [],
        dependencyOutputs: {},
        payload: { command: "Generate Video: Bioluminescent Deep Sea Wonders Quiz" },
      });

      await executors.FLOOR_STRATEGY({
        taskId: "task_f01_strategy",
        dependencies: [],
        dependencyOutputs: {},
        payload: { command: "Generate Video: Bioluminescent Deep Sea Wonders Quiz" },
      });

      expect(spy).toHaveBeenCalledTimes(2);
      const f00Contract = spy.mock.calls[0][0].researchContract;
      const f01Contract = spy.mock.calls[1][0].researchContract;
      expect(f00Contract?.engineId).toBe("quiz");
      expect(f00Contract).toEqual(f01Contract);
    } finally {
      spy.mockRestore();
    }
  });
});
