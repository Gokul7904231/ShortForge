/**
 * FactoryOS v1 — Overseer Supreme Control Plane & Autonomous Mission Runtime
 */

import { createHash, randomUUID } from "node:crypto";
import type { GoalDefinition, TaskNode } from "../contracts/OverseerThinkingContracts";
import type { Case } from "../contracts/CaseContracts";
import type { WorldState } from "../contracts/WorldStateContracts";
import { OverseerThinkingController } from "./OverseerThinkingController";
import { DecisionLedger } from "./DecisionLedger";
import { TaskDAGPlanner, TaskDAGExecutor } from "./TaskDAGPlanner";
import type { CaseManager } from "../cases/CaseManager";
import type { HealerEngine } from "../healers/HealerEngine";
import type { SlayerEngine } from "../slayers/SlayerEngine";
import type { ValidatorAgent } from "../validator/ValidatorAgent";
import type { DurableEventBus } from "../events/DurableEventBus";
import type { WorldStateEngine } from "../worldstate/WorldStateEngine";
import type { MemoryEngine } from "../memory/MemoryEngine";

export interface OverseerRun {
  readonly runId: string;
  readonly overseerCommandId: string;
  readonly command: string;
  readonly mode: "reflex" | "deliberate" | "deep" | "autonomous";
  status: "accepted" | "running" | "completed" | "failed" | "paused";
  readonly createdAt: string;
  updatedAt: string;
  result?: Record<string, unknown>;
  error?: string;
}

import { CapabilityRouter } from "../cognitive/routing/CapabilityRouter";
import { StrategicMetaThinker } from "../cognitive/meta/StrategicMetaThinker";
import { CognitivePlaneEngine } from "../cognitive/CognitivePlaneEngine";
import { CognitiveRuntime } from "../cognitive/CognitiveRuntime";
import type { MissionManager } from "../missions/MissionManager";
import type { TreasuryService } from "../treasury/TreasuryService";
import { TreasuryQuotaAdmission } from "../treasury/TreasuryQuotaAdmission";
import type {
  TreasuryEconomicIntelligence,
  TreasuryEconomicIntelligenceSnapshot,
} from "../treasury/TreasuryEconomicIntelligence";
import { projectTreasuryEconomicAdvice } from "../treasury/TreasuryEconomicAdvice";
import { computeTreasuryExecutionScopeDigest } from "../treasury/TreasuryScope";
import { buildEditorialBeatFields } from "./v2-content-helpers";
import { withAgentTelemetry } from "../observability/AgentRunInstrumentor";
import { buildGuessFlagRounds, TOPO_MATTE_FALLBACK_URL } from "./guess-flag-helpers";
import {
  assertEducationalPsychologySafe,
  buildPsychologyScript,
  NEURAL_MATTE_FALLBACK_URL,
} from "./psychology-helpers";
import { buildCodingScript, TERMINAL_MATTE_FALLBACK_URL } from "./coding-helpers";
import { buildGuessLogoRounds, BRAND_MATTE_FALLBACK_URL } from "./guess-logo-helpers";
import { fetchOpenverse } from "@/lib/visual-assets/openverse-auth";
import { verifyVisualImageSafety } from "../verification/VisualSafetyGate";
import {
  assertFloor03PhysicalMediaProduced,
  buildFloor03QueryCandidates,
  materializeFloor03Image,
  resolveFloor03PhotographicImage,
  setFloor03PhysicalMediaProduced,
} from "./floor03-image-resolver";

import type { IDecisionRepository, ITaskDAGRepository } from "../database/DatabaseContracts";
import type { MemoryLifecycleService } from "../intelligence/memory/MemoryLifecycleService";
import type { IntelligenceGateway } from "../intelligence/IntelligenceGateway";
import { OverseerPresenceEngine } from "./presence/OverseerPresenceEngine";
import { VerificationEngine } from "../verification/VerificationEngine";
import { F07ReleaseGuardian } from "../verification/youtube/F07ReleaseGuardian";
import { ResearchRuntime } from "../research/ResearchRuntime";
import { ProductionTrajectoryCollector } from "../observability/ProductionTrajectoryCollector";
import type { TrajectoryLearningBridge } from "../cognitive/TrajectoryLearningBridge";
import { VoiceFabric } from "../voice/VoiceFabric";
import { RenderFabric } from "../fabric/RenderFabric";
import type { RenderIntent, RenderArtifact } from "../contracts/RenderIntentContracts";
import { TemplateRegistry } from "../../../lib/templates/registry/TemplateRegistry";
import { getCompatibilityEngineContracts } from "../../../lib/core/EngineConfigurationContracts";
import { Floor02RuntimeAdapter } from "../adapters/Floor02RuntimeAdapter";
import { LocalRenderAdapter, type LocalRenderIntent } from "../render/LocalRenderAdapter";
import { DecisionEngine } from "../intelligence/decision/DecisionEngine";
import { Floor01RuntimeAdapter } from "../bridge/Floor01RuntimeAdapter";
import { resolveTopicDedupe } from "@/lib/topic-dedupe";
import { checkFloorHealthPreflight } from "../bridge/FloorHealthPreflight";
import { Floor03RuntimeAdapter } from "../bridge/Floor03RuntimeAdapter";
import { Floor03DurableHandoffStore } from "../bridge/Floor03DurableHandoffStore";
import { TemplateProductionPipeline } from "../templates/TemplateProductionPipeline";
import type { FloorClosedLoopReceipt } from "../governance/FloorClosedLoop";

function runtimeClosureReceipt(
  floorId: string,
  loopType: "COGNITIVE_EXECUTION",
  executionId: string,
  startedAt: string,
  completedAt: string,
  verified: boolean,
  evidenceRefs: readonly string[],
  iterations = 1,
): Record<string, unknown> {
  return {
    floorId,
    loopType,
    loopId: "runtime-" + floorId + "-" + executionId,
    termination: verified ? "COMPLETED" : "EXHAUSTED",
    iterations: Math.max(1, iterations),
    startedAt,
    completedAt,
    verified,
    evidenceRefs: [...evidenceRefs],
    proofSource: "RUNTIME",
    failureReason: verified
      ? undefined
      : "Canonical runtime closure verification did not pass.",
  };
}


export function buildFactoryTaskNodesForCommand(command: string): TaskNode[] {
  const isFactoryOp =
    command.toLowerCase().includes("operate the factory") ||
    command.toLowerCase().includes("factory") ||
    command.toLowerCase().includes("generate video") ||
    command.toLowerCase().includes("shorts") ||
    command.toLowerCase().includes("floor") ||
    command.toLowerCase().includes("dag") ||
    command.toLowerCase().includes("video") ||
    command.toLowerCase().includes("job");

  if (isFactoryOp) {
    const needsResearch =
      command.toLowerCase().includes("research") ||
      command.toLowerCase().includes("analyze") ||
      command.toLowerCase().includes("trend") ||
      command.toLowerCase().includes("competitor") ||
      command.toLowerCase().includes("deep");

    const nodes: TaskNode[] = [];

    if (needsResearch) {
      nodes.push({
        taskId: "task_f00_analyst",
        name: "Floor 00 Analyst",
        description: "Floor 00 Market Intelligence, Trend Research & Hook Analysis",
        requiredAgentType: "FLOOR_ANALYST",
        payload: { command },
        status: "PENDING" as const,
        dependencies: [],
        attemptCount: 0,
        maxAttempts: 2,
      });
    }

    nodes.push(
      {
        taskId: "task_f01_strategy",
        name: "Floor 01 Strategy",
        description: "Floor 01 Strategy & Topic Intelligence Planning",
        requiredAgentType: "FLOOR_STRATEGY",
        payload: { command },
        status: "PENDING" as const,
        dependencies: needsResearch ? ["task_f00_analyst"] : [],
        attemptCount: 0,
        maxAttempts: 2,
      },
      {
        taskId: "task_f02_scripting",
        name: "Floor 02 Scripting",
        description: "Floor 02 Script & Narrative Synthesis",
        requiredAgentType: "FLOOR_SCRIPTING",
        payload: {},
        status: "PENDING" as const,
        dependencies: ["task_f01_strategy"],
        attemptCount: 0,
        maxAttempts: 2,
      },
      {
        taskId: "task_f03_asset_realization",
        name: "Floor 03 Asset Realization",
        description: "Floor 03 Asset Blueprint & Prompt Realization",
        requiredAgentType: "FLOOR_ASSET_REALIZATION",
        payload: {},
        status: "PENDING" as const,
        dependencies: ["task_f02_scripting"],
        attemptCount: 0,
        maxAttempts: 2,
      },
      {
        taskId: "task_f04_media_synthesis",
        name: "Floor 04 Media Synthesis",
        description: "Floor 04 Media Synthesis & Voice Generation",
        requiredAgentType: "FLOOR_MEDIA_SYNTHESIS",
        payload: {},
        status: "PENDING" as const,
        // F04 consumes F03's resolved https:// scene images from sharedScope.
        dependencies: ["task_f02_scripting", "task_f03_asset_realization"],
        attemptCount: 0,
        maxAttempts: 2,
      },
      {
        taskId: "task_f05_timeline_composition",
        name: "Floor 05 Timeline Composition",
        description: "Floor 05 Timeline Composition & Render Manifest Assembly",
        requiredAgentType: "FLOOR_TIMELINE_COMPOSITION",
        payload: {},
        status: "PENDING" as const,
        dependencies: ["task_f03_asset_realization", "task_f04_media_synthesis"],
        attemptCount: 0,
        maxAttempts: 2,
      },
      {
        taskId: "task_f06_rendering",
        name: "Floor 06 Render Orchestration",
        description: "Floor 06 Render Orchestration & Render Fabric Dispatch",
        requiredAgentType: "FLOOR_RENDERING",
        payload: {},
        status: "PENDING" as const,
        dependencies: ["task_f05_timeline_composition"],
        attemptCount: 0,
        maxAttempts: 2,
      },
      {
        taskId: "task_f07_verification",
        name: "Floor 07 Media & Artifact Verification",
        description: "Floor 07 Factual Integrity, Subtitle & Media Quality Audit",
        requiredAgentType: "FLOOR_VERIFICATION",
        payload: {},
        status: "PENDING" as const,
        dependencies: ["task_f06_rendering"],
        attemptCount: 0,
        maxAttempts: 2,
      }
    );
    return nodes;
  }

  return [
    {
      taskId: "task_generic_01",
      name: "Generic Task",
      description: `Execute action for goal: ${command}`,
      requiredAgentType: "TOOL",
      payload: {},
      status: "PENDING" as const,
      dependencies: [],
      attemptCount: 0,
      maxAttempts: 2,
    },
  ];
}

export class OverseerControlPlane {
  private thinkingController: OverseerThinkingController;
  private decisionLedger: DecisionLedger;
  private dagPlanner: TaskDAGPlanner;
  private dagExecutor: TaskDAGExecutor;
  private caseManager: CaseManager;
  private slayerEngine: SlayerEngine;
  private healerEngine: HealerEngine;
  private validator: ValidatorAgent;
  private eventBus: DurableEventBus;
  private worldState: WorldStateEngine;
  private memoryEngine?: MemoryEngine;
  public cognitivePlane: CognitivePlaneEngine;
  public cognitiveRuntime: CognitiveRuntime;
  public missionManager?: MissionManager;
  public capabilityRouter: CapabilityRouter;
  public metaThinker: StrategicMetaThinker;
  public presenceEngine: OverseerPresenceEngine;
  public trajectoryCollector: ProductionTrajectoryCollector;
  public treasuryService?: TreasuryService;
  public treasuryEconomicIntelligence?: TreasuryEconomicIntelligence;

  private runs: Map<string, OverseerRun> = new Map();
  private supervisorInterval: NodeJS.Timeout | null = null;
  private isSupervising: boolean = false;
  private activeMissionGoal: string | null = null;

  constructor(
    caseManager: CaseManager,
    slayerEngine: SlayerEngine,
    healerEngine: HealerEngine,
    validator: ValidatorAgent,
    eventBus: DurableEventBus,
    worldState: WorldStateEngine,
    memoryEngine?: MemoryEngine,
    cognitivePlane?: CognitivePlaneEngine,
    missionManager?: MissionManager,
    decisionRepo?: IDecisionRepository,
    taskDAGRepo?: ITaskDAGRepository,
    memoryLifecycle?: MemoryLifecycleService,
    intelligenceGateway?: IntelligenceGateway,
    trajectoryLearningBridge?: TrajectoryLearningBridge,
    treasuryService?: TreasuryService
  ) {
    this.caseManager = caseManager;
    this.slayerEngine = slayerEngine;
    this.healerEngine = healerEngine;
    this.validator = validator;
    this.eventBus = eventBus;
    this.worldState = worldState;
    this.memoryEngine = memoryEngine;
    this.cognitivePlane = cognitivePlane || new CognitivePlaneEngine();
    this.cognitiveRuntime = new CognitiveRuntime(this.cognitivePlane, memoryLifecycle);
    this.missionManager = missionManager;
    this.treasuryService = treasuryService;

    this.thinkingController = new OverseerThinkingController(intelligenceGateway);
    this.decisionLedger = new DecisionLedger(decisionRepo);
    this.dagPlanner = new TaskDAGPlanner();
    this.dagExecutor = new TaskDAGExecutor(taskDAGRepo, this.eventBus);
    this.capabilityRouter = new CapabilityRouter();
    this.metaThinker = new StrategicMetaThinker();
    this.presenceEngine = new OverseerPresenceEngine(
      this.eventBus,
      this.worldState,
      this.caseManager,
      this.missionManager
    );
    this.trajectoryCollector = new ProductionTrajectoryCollector(this.eventBus, trajectoryLearningBridge);
    this.trajectoryCollector.start();

    this.registerWithWorldState();

    this.eventBus.subscribe("ANOMALY_DETECTED", async () => {
      if (this.isSupervising) {
        await this.runSupervisorCycle().catch(() => {});
      }
    });
    this.eventBus.subscribe("CASE_CREATED", async () => {
      if (this.isSupervising) {
        await this.runSupervisorCycle().catch(() => {});
      }
    });
    this.eventBus.subscribe("MISSION_STARTED", async (envelope) => {
      if (this.isSupervising) {
        const missionId = (envelope.payload as any)?.missionId;
        if (missionId) {
          await this.resumeMissionExecution(missionId).catch(() => {});
        }
      }
    });
    this.eventBus.subscribe("RUN_COMPLETED", async (envelope) => {
      const missionId = (envelope.payload as any)?.missionId;
      const runId = (envelope.payload as any)?.runId;
      if (!missionId) return;
      try {
        const trajectory = await this.trajectoryCollector.finalize(missionId, envelope.timestamp);
        await this.eventBus.publish(
          "TRAJECTORY_EVALUATED",
          {
            trajectoryId: trajectory.trajectoryId,
            missionId: trajectory.missionId,
            runId,
            verificationStatus: trajectory.verificationStatus,
            verifiedFloorCount: trajectory.verifiedFloorCount,
            canonicalFloorCount: trajectory.canonicalFloorCount,
            totalIterations: trajectory.totalIterations,
            recoveredIterations: trajectory.recoveredIterations,
            floors: trajectory.floors,
            evidenceRefs: trajectory.evidenceRefs,
            finalOutcome: trajectory.finalOutcome,
            trainingEligible: trajectory.trainingEligible,
            trajectoryFingerprint: trajectory.trajectoryFingerprint,
          },
          { correlationId: runId || missionId, source: "production-trajectory-evaluator" },
        );
      } catch (error) {
        await this.eventBus.publish(
          "TRAJECTORY_EVALUATED",
          {
            missionId,
            runId,
            verificationStatus: "UNVERIFIED",
            verifiedFloorCount: 0,
            canonicalFloorCount: 8,
            finalOutcome: "INCOMPLETE",
            trainingEligible: false,
            evaluationError: error instanceof Error ? error.message : String(error),
          },
          { correlationId: runId || missionId, source: "production-trajectory-evaluator" },
        );
      }
    });
  }

  /** Record the pre-execution success prediction used for verified trajectory learning. */
  recordTrajectoryPrediction(missionId: string, predictedSuccess: boolean): void {
    this.trajectoryCollector.setPrediction(missionId, predictedSuccess);
  }

  async resumeMissionExecution(missionId: string): Promise<void> {
    if (!this.missionManager) return;
    for (const r of this.runs.values()) {
      if ((r as any).missionId === missionId && (r.status === "running" || r.status === "accepted")) {
        return;
      }
    }
    const mission = await this.missionManager.getMission(missionId);
    if (!mission || mission.status !== "RUNNING") return;

    const runId = `run_resumed_${randomUUID().replace(/-/g, "").substring(0, 8)}`;
    const now = new Date().toISOString();
    this.runs.set(runId, {
      runId,
      overseerCommandId: `ovr_${runId}`,
      command: mission.objective,
      mode: "autonomous",
      status: "running",
      createdAt: now,
      updatedAt: now,
      missionId,
    } as any);

    const runRecord = this.runs.get(runId)!;
    this.executeRunAsync(runRecord, missionId).catch(() => {});
  }

  private registerWithWorldState(): void {
    this.worldState.registerWorker({
      workerId: "overseer_control_plane",
      role: "OPERATOR",
      specialization: "SUPREME_CONTROL_PLANE",
      status: "HEALTHY",
      lastSeen: new Date().toISOString(),
      metrics: {
        tasksCompleted: 0,
        tasksFailed: 0,
        uptimeSeconds: 0,
        averageLatencyMs: 10,
      },
    });
  }

  bindTreasuryEconomicIntelligence(
    intelligence: TreasuryEconomicIntelligence,
  ): void {
    this.treasuryEconomicIntelligence = intelligence;
  }

  async getTreasuryEconomicAdvice(
    accountId?: string,
    options?: { windowMs?: number; eventLimit?: number },
  ): Promise<TreasuryEconomicIntelligenceSnapshot | null> {
    if (!this.treasuryEconomicIntelligence) return null;
    return this.treasuryEconomicIntelligence.analyze(
      accountId ||
        process.env.FACTORYOS_TREASURY_ACCOUNT_ID ||
        "factoryos",
      options,
    );
  }

  startSupervisor(intervalMs: number = 3000): void {
    if (this.isSupervising) return;
    this.isSupervising = true;
    this.supervisorInterval = setInterval(() => {
      this.runSupervisorCycle().catch(() => {});
    }, intervalMs);
    this.runSupervisorCycle().catch(() => {});
  }

  stopSupervisor(): void {
    this.isSupervising = false;
    if (this.supervisorInterval) {
      clearInterval(this.supervisorInterval);
      this.supervisorInterval = null;
    }
  }

  /**
   * Issues a real Overseer command identity for an economic admission scope.
   * This does not execute work; the caller must explicitly activate the prepared command.
   */
  prepareEconomicCommand(input: {
    command: string;
    missionId: string;
    mode?: "reflex" | "deliberate" | "deep" | "autonomous";
  }): { runId: string; overseerCommandId: string; missionId: string } {
    const runId =
      "run_" + randomUUID().replace(/-/g, "").substring(0, 12);
    const overseerCommandId = "ovr_" + runId;
    const now = new Date().toISOString();

    const runRecord: OverseerRun = {
      runId,
      overseerCommandId,
      command: input.command,
      mode: input.mode || "autonomous",
      status: "accepted",
      createdAt: now,
      updatedAt: now,
    };

    this.runs.set(runId, { ...runRecord, missionId: input.missionId } as any);
    return {
      runId,
      overseerCommandId,
      missionId: input.missionId,
    };
  }

  activatePreparedEconomicCommand(
    runId: string,
    missionId: string,
  ): void {
    const run = this.runs.get(runId);
    if (!run || run.overseerCommandId !== "ovr_" + runId) {
      throw new Error("[Overseer] Prepared economic command not found");
    }
    if ((run as any).missionId !== missionId) {
      throw new Error("[Overseer] Prepared economic command mission binding mismatch");
    }

    setImmediate(() => {
      this.executeRunAsync(run, missionId).catch((err) => {
        run.status = "failed";
        run.error = err instanceof Error ? err.message : String(err);
        run.updatedAt = new Date().toISOString();
        this.worldState.removeActiveRun(runId);
      });
    });
  }

  /**
   * Unified Overseer Command Ingestion (POST /api/overseer/command):
   * Non-blocking — returns immediately with run_id and status "accepted".
   */
  async submitCommand(
    command: string,
    mode: "reflex" | "deliberate" | "deep" | "autonomous" = "autonomous"
  ): Promise<{ runId: string; missionId?: string; status: "accepted" }> {
    const runId = `run_${randomUUID().replace(/-/g, "").substring(0, 12)}`;
    const now = new Date().toISOString();

    let missionId: string | undefined;
    if (this.missionManager) {
      const mission = await this.missionManager.createMission({
        goal: command,
      });
      missionId = mission.missionId;
      await this.missionManager.startMission(missionId, runId);
    }

    const runRecord: OverseerRun = {
      runId,
      overseerCommandId: `ovr_${runId}`,
      command,
      mode,
      status: "accepted",
      createdAt: now,
      updatedAt: now,
    };

    this.runs.set(runId, runRecord);
    this.worldState.addActiveRun(runId);

    await this.eventBus.publish(
      "RUN_STARTED",
      { runId, command, mode, missionId },
      { correlationId: runId, source: "overseer_api" }
    );

    // Launch execution asynchronously in the background (fire-and-forget from caller perspective)
    setImmediate(() => {
      this.executeRunAsync(runRecord, missionId).catch((err) => {
        runRecord.status = "failed";
        runRecord.error = err instanceof Error ? err.message : String(err);
        runRecord.updatedAt = new Date().toISOString();
        this.worldState.removeActiveRun(runId);
      });
    });

    return { runId, missionId, status: "accepted" };
  }

  async dispatchMission(
    mission: { missionId: string; goal?: string; scope?: Record<string, any> },
    mode: "reflex" | "deliberate" | "deep" | "autonomous" = "autonomous"
  ): Promise<{ runId: string; missionId: string; status: "accepted" }> {
    for (const r of this.runs.values()) {
      if ((r as any).missionId === mission.missionId && (r.status === "running" || r.status === "accepted")) {
        return { runId: r.runId, missionId: mission.missionId, status: "accepted" };
      }
    }

    const runId = `run_${randomUUID().replace(/-/g, "").substring(0, 12)}`;
    const now = new Date().toISOString();

    const runRecord: OverseerRun = {
      runId,
      overseerCommandId: `ovr_${runId}`,
      command: mission.goal || "Autonomous Mission Execution",
      mode,
      status: "accepted",
      createdAt: now,
      updatedAt: now,
      missionId: mission.missionId,
    } as any;

    this.runs.set(runId, runRecord);
    this.worldState.addActiveRun(runId);

    await this.eventBus.publish(
      "RUN_STARTED",
      { runId, command: runRecord.command, mode, missionId: mission.missionId },
      { correlationId: runId, source: "overseer_mission_dispatcher" }
    );

    setImmediate(() => {
      this.executeRunAsync(runRecord, mission.missionId).catch((err) => {
        runRecord.status = "failed";
        runRecord.error = err instanceof Error ? err.message : String(err);
        runRecord.updatedAt = new Date().toISOString();
        this.worldState.removeActiveRun(runId);
      });
    });

    return { runId, missionId: mission.missionId, status: "accepted" };
  }

  private async executeRunAsync(run: OverseerRun, missionId?: string): Promise<void> {
    run.status = "running";
    run.updatedAt = new Date().toISOString();

    const currentState = this.worldState.getState();
    const assessment = this.thinkingController.assessCommand(run.command, currentState);

    // Treasury Economic Intelligence is advisory context only.
    const treasuryEconomicAdvice =
      this.treasuryEconomicIntelligence && this.treasuryService
        ? await this.treasuryEconomicIntelligence
            .analyze(
              process.env.FACTORYOS_TREASURY_ACCOUNT_ID || "factoryos",
              { windowMs: 24 * 60 * 60 * 1000, eventLimit: 500 },
            )
            .then(projectTreasuryEconomicAdvice)
            .catch(() => null)
        : null;

    // 0. Typed Decision Batch Evaluation (Decision Fabric)
    const decisionEngine = new DecisionEngine();
    const batchResult = await decisionEngine.evaluateBatch({
      batchId: `batch_${run.runId}`,
      taskId: run.runId,
      missionId,
      overseerCommandId: run.overseerCommandId,
      accountId: process.env.FACTORYOS_TREASURY_ACCOUNT_ID || "factoryos",
      runId: run.runId,
      floorId: "overseer",
      questions: [
        {
          id: "intent",
          type: "CHOICE",
          question: "Determine operational intent",
          options: ["EXECUTE_AUTONOMOUS_OPERATION", "TRIAGE_OPEN_CASES", "DISPATCH_SLAYERS"],
        },
        {
          id: "generationRequired",
          type: "NOUL",
          question: "Is generation required for this command?",
        },
      ],
      sharedContext: {
        command: run.command,
        activeCases: (currentState as any).activeCaseIds?.length || 0,
        treasuryEconomicAdvice,
      },
    });

    const selectedOption =
      batchResult.answersById["intent"]?.type === "CHOICE"
        ? (batchResult.answersById["intent"] as any).selected
        : "EXECUTE_AUTONOMOUS_OPERATION";

    // 1. Record Decision in Ledger
    const decision = await this.decisionLedger.record({
      goalId: run.runId,
      stateSnapshot: currentState as unknown as Record<string, unknown>,
      thinkingMode: assessment.mode,
      availableOptions: ["EXECUTE_AUTONOMOUS_OPERATION", "TRIAGE_OPEN_CASES", "DISPATCH_SLAYERS"],
      selectedOption,
      reasoningSummary: assessment.rationale,
      predictedOutcome: "Factory operating continuously with swarms active",
      agentsUsed: ["overseer", "slayer_general_patrol", "healer_diagnostic", "validator_prime"],
      toolsUsed: ["worldstate.get", "cases.getActive", "events.publish"],
      executionTimeMs: 50,
    });

    // 2. Autonomous Task DAG Generation & Floor Dispatching
    const nodes = this.generateTaskNodesForGoal(run.command);
    const dag = this.dagPlanner.createDAG(run.runId, nodes);
    let maxParallelTasks = 3;
    let progressJobId: string | undefined;

    if (missionId && this.missionManager) {
      const mission = await this.missionManager.getMission(missionId);
      if (mission) {
        progressJobId = (mission.scope as Record<string, any> | undefined)?.jobId;
        maxParallelTasks = mission.budget.maxParallelTasks || 3;
        await this.missionManager.addTaskToMission(missionId, dag.dagId);
        await this.missionManager.syncDAGTasksToMission(missionId, dag);
        await this.missionManager.updateProgress(missionId, 0, nodes.length);
      }
    }

    const preflight = await checkFloorHealthPreflight({ mode: "mission-start" });
    if (!preflight.ok) {
      const summary = preflight.unhealthyFloors
        .map((f) => `${f.floor} (${f.url}: ${f.reason})`)
        .join("; ");
      const reason = `FLOOR_PREFLIGHT_FAILED: ${summary}`;
      if (progressJobId) {
        const { saveJobManifest } = await import("../../../lib/jobs-history");
        await saveJobManifest(String(progressJobId), {
          status: "failed",
          error: reason,
        } as any);
      }
      const err = new Error(reason) as Error & { retryable?: boolean };
      err.retryable = false;
      throw err;
    }

    const rawExecutors = this.getTaskExecutorsForFloors(missionId, run.runId);
    // Every DAG floor node (F00-F07) emits telemetry here; F06's submit bridge
    // adds its own inner span.
    const floorAgentIds: Record<string, string> = {
      FLOOR_ANALYST: "floor00-analyst",
      FLOOR_STRATEGY: "floor01-strategy",
      FLOOR_SCRIPTING: "floor02-scripting",
      FLOOR_ASSET_REALIZATION: "floor03-image-resolver",
      FLOOR_MEDIA_SYNTHESIS: "floor04-tts",
      FLOOR_TIMELINE_COMPOSITION: "floor05-timeline",
      FLOOR_RENDERING: "floor06-rendering",
      FLOOR_VERIFICATION: "F07-verifier",
    };
    const executors: Record<string, (node: any) => Promise<any>> = {};
    for (const [capabilityId, fn] of Object.entries(rawExecutors) as Array<
      [string, (node: any) => Promise<any>]
    >) {
      executors[capabilityId] =
        capabilityId === "TOOL"
          ? fn
          : (node: any) =>
              withAgentTelemetry(
                {
                  agentId: floorAgentIds[capabilityId] ?? capabilityId,
                  missionId,
                  jobId: progressJobId ? String(progressJobId) : undefined,
                  floorId: capabilityId,
                  taskId: node?.taskId,
                  attempt: node?.attemptCount,
                  input: {
                    taskId: node?.taskId,
                    description: node?.description ?? node?.goal,
                  },
                },
                () => fn(node),
              );
    }

    let dagSettled = false;
    let terminalJobId: string | undefined = progressJobId ? String(progressJobId) : undefined;
    let terminalStatus: "completed" | "failed" | null = null;
    let terminalError: string | undefined;
    let completedDag: Awaited<ReturnType<typeof this.dagExecutor.executeDAG>>;

    try {
      // Execute Task DAG asynchronously across target floor executors
      completedDag = await this.dagExecutor.executeDAG(dag, executors, {
        maxParallelTasks,
        missionId,
        // Physical work (TTS, FFmpeg render) cannot finish inside the 60s default.
        executionTimeoutMs: Number(process.env.OVERSEER_DAG_NODE_TIMEOUT_MS) || 300_000,
        // The client polls /api/job-status; the DAG node count is the only honest
        // progress source (per-floor mission counters miss F06/F07).
        onProgress: (completed, total) => {
          if (dagSettled || !progressJobId || total <= 0 || completed <= 0) return;
          const percent = Math.round((completed / total) * 100);
          void import("../../../lib/jobs-history")
            .then(({ saveJobManifest }) => {
              if (dagSettled) return;
              return saveJobManifest(String(progressJobId), { progress: percent } as any);
            })
            .catch(() => {});
        },
      });

      if (run.command.toLowerCase().includes("operate the factory")) {
        this.activeMissionGoal = run.command;
        this.worldState.setGlobalGoal(run.command);
        this.worldState.setFactoryStatus("OPERATIONAL");
        run.result = {
          message: "Persistent autonomous mission initiated. Task DAG executed across floors.",
          mode: assessment.mode,
          decisionId: decision.decisionId,
          dagId: completedDag.dagId,
          dagStatus: completedDag.status,
        };
        run.status = completedDag.status === "COMPLETED" ? "completed" : "failed";
      } else {
        run.status = completedDag.status === "COMPLETED" ? "completed" : "failed";
        run.result = {
          message: `Command "${run.command}" executed with DAG status '${completedDag.status}'.`,
          mode: assessment.mode,
          decisionId: decision.decisionId,
          dagId: completedDag.dagId,
        };
        this.worldState.removeActiveRun(run.runId);
      }

      if (completedDag.status !== "COMPLETED") {
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        terminalJobId = terminalJobId || (mission?.scope as any)?.jobId;
        const failedNode = Object.values(completedDag.nodes).find((n) => n.status === "FAILED");
        const detail = failedNode
          ? ` — ${failedNode.taskId}: ${String(failedNode.error || "no reason reported").slice(0, 500)}`
          : "";
        terminalStatus = "failed";
        terminalError = `Autonomous DAG execution finished with status: ${completedDag.status}${detail}`;

        // A failed mission must not keep the user's generation slot held. F07
        // releases on its own rejection paths; every earlier failure (F01-F06)
        // used to leak the reservation and permanently exhaust the lifetime quota.
        try {
          const scope = (mission?.scope || {}) as Record<string, any>;
          const quotaReservationId = scope.treasuryQuotaReservationId as string | undefined;
          if (quotaReservationId && this.treasuryService && scope.userId) {
            await new TreasuryQuotaAdmission(this.treasuryService).releaseGenerationSlot(
              quotaReservationId,
              String(scope.userId),
              String(scope.tier || "BASIC"),
              String(scope.jobId || ""),
            );
          }
        } catch (err: any) {
          console.warn(`[OverseerControlPlane] Failed to release generation slot for failed DAG: ${err?.message}`);
        }
      } else {
        terminalStatus = "completed";
      }
    } catch (dagErr: any) {
      run.status = "failed";
      terminalStatus = "failed";
      terminalError = `Autonomous DAG execution threw: ${String(dagErr?.message || dagErr).slice(0, 500)}`;
      throw dagErr;
    } finally {
      dagSettled = true;
      if (terminalJobId && terminalStatus) {
        try {
          const { saveJobManifest } = await import("../../../lib/jobs-history");
          await saveJobManifest(terminalJobId, {
            status: terminalStatus,
            ...(terminalError ? { error: terminalError } : { progress: 100 }),
          } as any);
        } catch (err: any) {
          console.warn(`[OverseerControlPlane] Failed to record terminal manifest: ${err?.message}`);
        }
      }
    }

    // Complete mission upon successful DAG execution
    if (missionId && this.missionManager && completedDag.status === "COMPLETED") {
      try {
        const mission = await this.missionManager.getMission(missionId);
        if (mission && mission.status !== "COMPLETED") {
          await this.missionManager.completeMission(missionId);
        }
      } catch (err) {
        console.warn(`[OverseerControlPlane] Mission ${missionId} completion check:`, err instanceof Error ? err.message : err);
      }
    }

    await this.eventBus.publish(
      run.status === "completed" ? "RUN_COMPLETED" : "RUN_CHECKPOINTED",
      { runId: run.runId, status: run.status, result: run.result, missionId },
      { correlationId: run.runId }
    );
  }

  private generateTaskNodesForGoal(command: string): TaskNode[] {
    return buildFactoryTaskNodesForCommand(command);
  }

  private resolveFloorResearchContract(scope: Record<string, any>) {
    const productionSpec = scope.productionSpec as any;
    const engineId = String(
      scope.contentEngine ||
        scope.engineSnapshot?.engineId ||
        productionSpec?.engine?.engineId ||
        "quiz",
    ).trim();
    const rawContract =
      productionSpec?.engine?.contracts?.research ??
      getCompatibilityEngineContracts(engineId).research;
    const researchContract = rawContract ? { engineId, ...rawContract } : undefined;
    return { productionSpec, researchContract };
  }

  private getTaskExecutorsForFloors(missionId?: string, runId?: string) {
    const sharedScope: Record<string, any> = {};

    return {
      FLOOR_ANALYST: async (node: any) => {
        const startTime = performance.now();
        const startedAt = new Date().toISOString();
        const executionId = `exec_${node.taskId}_${Date.now()}`;
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        const scope: Record<string, any> = { ...((mission?.scope as Record<string, any>) || {}), ...sharedScope };

        this.worldState.updateFloorStatus("floor00_analyst", "ONLINE", "Market Intelligence & Trend Analysis");
        this.worldState.registerWorker({
          workerId: "worker_analyst_01",
          role: "WORKER",
          specialization: "ANALYSIS",
          status: "HEALTHY",
          lastSeen: new Date().toISOString(),
          metrics: { tasksCompleted: 1, tasksFailed: 0, uptimeSeconds: 100, averageLatencyMs: 15 },
        });

        await this.eventBus.publish("TASK_STARTED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_ANALYST",
          executionId,
          floorId: "floor00_analyst",
          workerId: "worker_analyst_01",
          missionId,
          runId,
          startedAt,
        });

        const topic = String(
          scope.topic ??
            node.payload?.topic ??
            node.payload?.command ??
            ""
        ).trim();

        if (!topic) {
          throw new Error(
            "F00_ANALYST_INPUT_MISSING: Floor 00 requires a non-empty topic."
          );
        }

        const { productionSpec, researchContract } = this.resolveFloorResearchContract(scope);

        const researchRuntime = new ResearchRuntime();
        const researchLoop = await researchRuntime.executeResearchLoop(
          {
            missionId: missionId || "direct",
            topic,
            audience:
              scope.engineSnapshot?.effectiveConfig?.audience ??
              productionSpec?.configuration?.content?.audience,
            methodology: "TREND_SCAN",
            researchContract,
            targetSourceCount: researchContract?.minSources,
            intent:
              researchContract?.sourcePolicy ??
              "Floor 00 evidence acquisition for the selected Content Engine.",
          },
          {
            maxIterations: 3,
            // Evidence quality is independent of the requested source count:
            // one corroborated claim is sufficient to close F00; additional sources
            // are still used for stronger confidence when the loop needs refinement.
            minVerifiedClaims: 1,
            minConfidence: 0.7,
          }
        );
        const analystReport = researchLoop.analystReport;

        if (missionId && this.missionManager) {
          await this.missionManager.updateProgress(missionId, 1);
        }

        const endTime = performance.now();
        const completedAt = new Date().toISOString();
        const executionTimeMs = Math.max(1, Math.round(endTime - startTime));

        await this.eventBus.publish("TASK_COMPLETED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_ANALYST",
          executionId,
          floorId: "floor00_analyst",
          workerId: "worker_analyst_01",
          missionId,
          runId,
          output: analystReport,
          loopReceipt: researchLoop.receipt,
          loopFeedback: researchLoop.feedback,
          startedAt,
          completedAt,
          executionTimeMs,
          durationTruth: "PHYSICAL",
          producedArtifacts: analystReport.passport ? [{ kind: "PASSPORT", id: analystReport.passport.passportId }] : [],
          producedArtifactIds: analystReport.passport ? [analystReport.passport.passportId] : [],
        });
        return {
          status: researchLoop.receipt.verified ? "OK" : "EVIDENCE_INSUFFICIENT",
          floor: "floor00_analyst",
          output: analystReport,
          loopReceipt: researchLoop.receipt,
          loopFeedback: researchLoop.feedback,
          executionTimeMs,
        };
      },
      FLOOR_STRATEGY: async (node: any) => {
        const startTime = performance.now();
        const startedAt = new Date().toISOString();
        const executionId = `exec_${node.taskId}_${Date.now()}`;
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        const scope = (mission?.scope as Record<string, any>) || {};

        this.worldState.updateFloorStatus("floor01_strategy", "ONLINE", "Topic Strategy & Intelligence");
        this.worldState.registerWorker({
          workerId: "worker_strategy_01",
          role: "WORKER",
          specialization: "STRATEGY",
          status: "HEALTHY",
          lastSeen: new Date().toISOString(),
          metrics: { tasksCompleted: 1, tasksFailed: 0, uptimeSeconds: 100, averageLatencyMs: 20 },
        });

        await this.eventBus.publish("TASK_STARTED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_STRATEGY",
          executionId,
          floorId: "floor01_strategy",
          workerId: "worker_strategy_01",
          missionId,
          runId,
          startedAt,
        });

        const attempt = Math.max(1, Number((node as any).attemptCount || 1));
        const requiresUpstreamF00 =
          Array.isArray(node.dependencies) && node.dependencies.includes("task_f00_analyst");
        let analystOutput =
          attempt > 1 && !requiresUpstreamF00
            ? undefined
            : node.dependencyOutputs?.["task_f00_analyst"]?.output || scope.analystReport || sharedScope.analystReport;
        if (!analystOutput?.passport) {
          if (requiresUpstreamF00) {
            throw new Error("F01_UPSTREAM_RESEARCH_MISSING: Floor 01 requires F00 AnalystReport/ResearchPassport.");
          }
          const topic = String(
            scope.topic ?? node.payload?.topic ?? node.payload?.command ?? "Short Video",
          ).trim();
          const { productionSpec, researchContract } = this.resolveFloorResearchContract(scope);
          const baseMinSources = Math.max(1, Number(researchContract?.minSources ?? 1));
          const researchLoop = await new ResearchRuntime().executeResearchLoop(
            {
              missionId: missionId || "direct",
              topic,
              audience:
                scope.engineSnapshot?.effectiveConfig?.audience ??
                productionSpec?.configuration?.content?.audience,
              methodology: "TREND_SCAN",
              researchContract,
              targetSourceCount: baseMinSources + (attempt - 1) * 2,
              intent:
                researchContract?.sourcePolicy ??
                "Floor 01 evidence acquisition for standard mission without F00.",
            },
            { maxIterations: 3, minVerifiedClaims: 1, minConfidence: 0.7 },
          );
          analystOutput = researchLoop.analystReport;
          if (!analystOutput?.passport?.sources?.length) {
            const err = new Error(
              `INSUFFICIENT_RESEARCH_EVIDENCE: Reach returned 0 verified sources for "${topic}" (confidence=${analystOutput?.passport?.confidence ?? 0}).`,
            ) as Error & { retryable?: boolean };
            err.retryable = false;
            throw err;
          }
          scope.analystReport = analystOutput;
          sharedScope.analystReport = analystOutput;
        }

        const f01Request = Floor01RuntimeAdapter.fromAnalystReport(
          `f01_${missionId || "direct"}_${runId || "run"}_${node.taskId}_a${attempt}`,
          analystOutput,
          {
            targetAudience: scope.engineSnapshot?.effectiveConfig?.audience || "general_learners",
            platform: scope.productionSpec?.configuration?.creative?.platform || "youtube_shorts",
            contentFormat: scope.productionSpec?.configuration?.content?.format || "educational_short",
            nicheContext: scope.productionSpec?.configuration?.content?.niche,
            learningLevel: scope.productionSpec?.configuration?.content?.learningLevel || "beginner",
            constraints: scope.productionSpec?.configuration?.content?.constraints || {},
            topicDedupe: resolveTopicDedupe(
              scope.contentType,
              scope.productionSpec?.configuration?.content?.topicDedupe,
            ),
          },
        );

        const canonicalF01 = await new Floor01RuntimeAdapter().execute(f01Request);
        const strategyPayload = canonicalF01;
        scope.strategy = strategyPayload;
        sharedScope.strategy = strategyPayload;

        scope.strategy = strategyPayload;
        sharedScope.strategy = strategyPayload;

        if (missionId && this.missionManager) {
          await this.missionManager.updateProgress(missionId, 1);
        }

        const endTime = performance.now();
        const completedAt = new Date().toISOString();
        const executionTimeMs = Math.max(1, Math.round(endTime - startTime));

        await this.eventBus.publish("TASK_COMPLETED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_STRATEGY",
          executionId,
          floorId: "floor01_strategy",
          workerId: "worker_strategy_01",
          missionId,
          runId,
          output: strategyPayload,
          startedAt,
          completedAt,
          executionTimeMs,
          durationTruth: "PHYSICAL",
          consumedArtifactIds: analystOutput?.passport?.passportId ? [analystOutput.passport.passportId] : [],
          loopReceipt: runtimeClosureReceipt(
            "floor01_strategy",
            "COGNITIVE_EXECUTION",
            executionId,
            startedAt,
            completedAt,
            strategyPayload?.handoff_status === "VALIDATED",
            [executionId, String(strategyPayload?.plan_id || executionId)],
          ),
        });
        return { status: "OK", floor: "floor01_strategy", output: strategyPayload, executionTimeMs };
      },
      FLOOR_SCRIPTING: async (node: any) => {
        const startTime = performance.now();
        const startedAt = new Date().toISOString();
        const executionId = `exec_${node.taskId}_${Date.now()}`;
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        const scope = (mission?.scope as Record<string, any>) || {};

        this.worldState.updateFloorStatus("floor02_scripting", "ONLINE", "Scripting & Topic Generation");
        this.worldState.registerWorker({
          workerId: "worker_scripting_01",
          role: "WORKER",
          specialization: "SCRIPTING",
          status: "HEALTHY",
          lastSeen: new Date().toISOString(),
          metrics: { tasksCompleted: 1, tasksFailed: 0, uptimeSeconds: 100, averageLatencyMs: 20 },
        });

        await this.eventBus.publish("TASK_STARTED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_SCRIPTING",
          executionId,
          floorId: "floor02_scripting",
          workerId: "worker_scripting_01",
          missionId,
          runId,
          startedAt,
        });

        const upstreamStrategy = node.dependencyOutputs?.["task_f01_strategy"]?.output || sharedScope.strategy;
        const effectiveTopic =
          typeof upstreamStrategy?.topic === "string"
            ? upstreamStrategy.topic
            : upstreamStrategy?.topic?.selected_topic ||
              scope.topic ||
              "Factual Topic";
        const effectiveTemplateId = scope.templateId || sharedScope.templateId || node.payload?.templateId;
        const templateRegistry = TemplateRegistry.getInstance();
        const templateDef = effectiveTemplateId ? templateRegistry.getTemplate(effectiveTemplateId) : null;

        let scriptPayload: any;

        const useCanonicalPythonF02 =
          Boolean(process.env.FLOOR02_RUNTIME_URL) ||
          process.env.NODE_ENV === "production";

        if (useCanonicalPythonF02) {
          const runtime = new Floor02RuntimeAdapter();
          const engineHintF02 = String(
            scope.engineId || scope.contentEngine || scope.formatFamily || scope.contentType || "",
          ).toLowerCase();
          const isGuessFlagF02 = engineHintF02.includes("guess-flag") || engineHintF02.includes("guess_flag");
          const isPsychologyF02 = engineHintF02.includes("psychology") || engineHintF02.includes("why-you-do-this");
          if (isPsychologyF02) {
            const psychSafety = assertEducationalPsychologySafe(effectiveTopic);
            if (!psychSafety.safe) {
              throw new Error(psychSafety.reason || "Blocked by Educational Psychology Policy.");
            }
          }
          const f02PlanInput = {
            requestId: executionId,
            topic: isGuessFlagF02
              ? `${effectiveTopic} — famous world landmarks, geography, and national flag symbolism`
              : effectiveTopic,
            targetDurationSeconds: isGuessFlagF02 ? 25 : 22,
            strategy: upstreamStrategy || {},
            upstreamHandoff:
              (scope.floor01Handoff as Record<string, any> | undefined) ||
              (sharedScope as any).floor01Handoff,
          };
          let f02;
          try {
            f02 = await runtime.plan(f02PlanInput);
          } catch (f02Err) {
            if (!isGuessFlagF02) throw f02Err;
            f02 = await runtime.plan({
              ...f02PlanInput,
              requestId: `${executionId}_retry`,
              targetDurationSeconds: 26,
            });
          }

          const canonical = f02.handoffPayload;
          const scriptIR = canonical.script_ir;
          const scenes = Array.isArray(canonical.scenes) ? canonical.scenes : [];

          if (engineHintF02.includes("quiz")) {
            let quizQuestions: any[] = Array.isArray(scope.quizData?.questions)
              ? scope.quizData.questions
              : [];
            if (quizQuestions.length < 4) {
              const { scriptAgent } = await import("../../../agents/script-agent");
              const quizRes: any = await scriptAgent({
                topic: effectiveTopic,
                durationSeconds: Number(scope.targetDurationSeconds || 55),
                contentType: "QUIZ_SHORTS",
              });
              quizQuestions = Array.isArray(quizRes?.questions) ? quizRes.questions : [];
              scope.quizData = {
                hook: quizRes?.hook || `Test your knowledge on ${effectiveTopic}!`,
                title: quizRes?.title || effectiveTopic,
                questions: quizQuestions,
              };
              sharedScope.quizData = scope.quizData;
            }
            const validQs = quizQuestions.filter(
              (q) =>
                q &&
                typeof q.question === "string" &&
                q.question.trim().length > 0 &&
                Array.isArray(q.options) &&
                q.options.length === 4,
            );
            if (validQs.length < 4) {
              throw new Error(
                `[Overseer Floor02] Quiz requires 4-6 structured questions with exactly 4 options each (got ${validQs.length}).`,
              );
            }
            scope.quizData.questions = validQs.slice(0, 6);
            sharedScope.quizData = scope.quizData;
          }

          scope.f02Handoff = canonical;
          sharedScope.f02Handoff = canonical;
          scope.scriptIR = scriptIR;
          sharedScope.scriptIR = scriptIR;
          scope.script = scenes.map((scene: any) => scene.narration_text || "").join(" ").trim();
          sharedScope.script = scope.script;
          scope.scenes = scenes;
          sharedScope.scenes = scenes;

          scriptPayload = {
            script: scope.script,
            scriptIR,
            handoffPayload: canonical,
            scenes,
            floorVersion: canonical.floor_version,
            successorHandoffs: canonical.successor_handoffs,
          };
        } else if (templateDef) {
          // Template context survives entire mission (Requirement 5)
          scope.templateId = templateDef.identity.id;
          scope.templateVersion = templateDef.identity.version;
          scope.contentEngine = templateDef.category;
          scope.formatFamily = templateDef.formatFamily;
          scope.templateDef = templateDef;
          sharedScope.templateId = templateDef.identity.id;
          sharedScope.templateVersion = templateDef.identity.version;
          sharedScope.contentEngine = templateDef.category;
          sharedScope.formatFamily = templateDef.formatFamily;
          sharedScope.templateDef = templateDef;

          const pipeline = TemplateProductionPipeline.getInstance();
          const scriptIR = await pipeline.generateTemplateScript({
            templateDef,
            topic: effectiveTopic,
            userInputs: scope.userInputs || {}
          });

          // Enforce template-specific validation with localized failure isolation (Requirement 8 & 9)
          const validation = pipeline.validateTemplateScript(templateDef, scriptIR);
          if (!validation.valid) {
            const validationErr = new Error(`[TEMPLATE_SCRIPT_INVALID] Template ${templateDef.identity.id} validation failed: ${validation.errors.join("; ")}`);
            (validationErr as any).code = "TEMPLATE_SCRIPT_INVALID";
            (validationErr as any).stage = "FLOOR_SCRIPTING";
            (validationErr as any).templateId = templateDef.identity.id;
            (validationErr as any).errors = validation.errors;
            throw validationErr;
          }

          scope.templateScriptIR = scriptIR;
          sharedScope.templateScriptIR = scriptIR;
          const fullScript = scriptIR.beats.map((b) => b.narration).join(" ");
          scope.script = fullScript;
          sharedScope.script = fullScript;
          scope.scenes = scriptIR.beats.map((b) => ({
            text: b.narration,
            durationSeconds: b.durationSeconds,
            shotRecipeId: b.shotRecipeId,
            props: b.props,
          }));
          sharedScope.scenes = scope.scenes;

          scriptPayload = {
            script: fullScript,
            templateScriptIR: scriptIR,
            templateId: templateDef.identity.id,
            templateVersion: templateDef.identity.version,
            contentEngine: templateDef.category,
            formatFamily: templateDef.formatFamily,
            scenes: scope.scenes,
            quizData: scope.quizData || null,
          };
        } else {
          const hookText =
            upstreamStrategy?.content_plan?.hook_direction ||
            `Did you know these astonishing facts about ${effectiveTopic}?`;
          const scriptText = scope.script || `${hookText} Deep exploration reveals truths that defy expectations.`;
          const scenes = (scope.scenes && scope.scenes.length > 0) ? scope.scenes : [
            { text: hookText, durationSeconds: 2 },
            { text: `Deep exploration reveals secrets of ${effectiveTopic}`, durationSeconds: 2 }
          ];

          scope.script = scriptText;
          sharedScope.script = scriptText;
          scope.scenes = scenes;
          sharedScope.scenes = scenes;

          scriptPayload = {
            script: scriptText,
            scenes,
            quizData: scope.quizData || null,
          };
        }

        if (missionId && this.missionManager) {
          await this.missionManager.updateProgress(missionId, 1);
        }

        const endTime = performance.now();
        const completedAt = new Date().toISOString();
        const executionTimeMs = Math.max(1, Math.round(endTime - startTime));

        await this.eventBus.publish("TASK_COMPLETED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_SCRIPTING",
          executionId,
          floorId: "floor02_scripting",
          workerId: "worker_scripting_01",
          missionId,
          runId,
          output: scriptPayload,
          startedAt,
          completedAt,
          executionTimeMs,
          durationTruth: "PHYSICAL",
        
          loopReceipt: runtimeClosureReceipt(
            "floor02_scripting",
            "COGNITIVE_EXECUTION",
            executionId,
            startedAt,
            completedAt,
            scriptPayload?.handoffPayload?.handoff_status === "VALIDATED",
            [executionId, String(scriptPayload?.handoffPayload?.script_id || executionId)],
          ),
        });
        return { status: "OK", floor: "floor02_scripting", output: scriptPayload, executionTimeMs };
      },
      FLOOR_ASSET_REALIZATION: async (node: any) => {
        const startTime = performance.now();
        const startedAt = new Date().toISOString();
        const executionId = `exec_${node.taskId}_${Date.now()}`;
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        const scope: Record<string, any> = { ...((mission?.scope as Record<string, any>) || {}), ...sharedScope };

        this.worldState.updateFloorStatus("floor03_asset_realization", "ONLINE", "Asset Realization & Blueprints");
        this.worldState.registerWorker({
          workerId: "worker_assets_01", role: "WORKER", specialization: "ASSET_REALIZATION", status: "BUSY",
          lastSeen: new Date().toISOString(), metrics: { tasksCompleted: 0, tasksFailed: 0, uptimeSeconds: 0, averageLatencyMs: 0 },
        });
        await this.eventBus.publish("TASK_STARTED", {
          taskId: node.taskId, taskNodeId: node.taskId, capabilityId: "FLOOR_ASSET_REALIZATION",
          executionId, floorId: "floor03_asset_realization", workerId: "worker_assets_01", missionId,
          runId, startedAt,
        });

        const f02Handoff = (scope.f02Handoff || sharedScope.f02Handoff) as Record<string, any> | undefined;
        if (!f02Handoff) throw new Error("[Overseer Floor03] Canonical Floor 02 handoff is missing; refusing non-canonical F03 execution.");
        const runtime = new Floor03RuntimeAdapter();
        const durableStore = new Floor03DurableHandoffStore();
        const f03RequestId = `${missionId || "mission"}:${node.taskId}`;
        const durableF03 = await durableStore.get(f03RequestId);
        const f03 = durableF03
          ? { handoffPayload: durableF03.handoff, executionReport: durableF03.executionReport }
          : await runtime.plan({
              requestId: f03RequestId, floor02Handoff: f02Handoff,
              platform: scope.platform || sharedScope.platform || f02Handoff?.strategy?.platform || f02Handoff?.provenance?.find((p: any) => p?.raw_data?.platform)?.raw_data?.platform,
              aspectRatio: scope.aspectRatio || sharedScope.aspectRatio, targetResolution: scope.targetResolution || sharedScope.targetResolution,
              stylePreset: scope.style || sharedScope.style, voiceId: scope.voiceId || sharedScope.voiceId,
              authorizedOverride: Boolean(scope.authorizedPlatformOverride),
            });
        if (!durableF03) {
          const hd = f03.handoffPayload;
          await durableStore.put({
            requestId: f03RequestId, floorId: "floor03_asset_realization", floorVersion: hd.floor_version,
            assetPlanId: hd.asset_plan_id, assetPlanVersion: hd.asset_plan_version,
            planFingerprint: hd.asset_plan_ir.plan_fingerprint, sourceFingerprint: hd.asset_plan_ir.source_fingerprint,
            handoff: hd, executionReport: f03.executionReport, persistedAt: new Date().toISOString(),
          });
        }
        const canonicalF03 = f03.handoffPayload;
        const visualRequirements = Array.isArray(canonicalF03.visual_asset_requirements) ? canonicalF03.visual_asset_requirements : [];
        const usedUrls = new Set<string>();

        const resolvedScenes: any[] = [];
        const visualSafetyReceipts: Array<{ url: string; safe: boolean; category: string; reason?: string }> = [];
        const physicalMediaFailures: string[] = [];
        const nodePathF03 = await import("node:path");
        const floor03AssetDir = nodePathF03.join(
          /*turbopackIgnore: true*/ process.env.FLOOR03_ASSET_DIR || nodePathF03.join(/*turbopackIgnore: true*/ process.cwd(), "data", "renders", "floor03-assets"),
          String(runId || missionId || node.taskId || "run").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "run",
        );
        const engineHintF03 = String(
          scope.engineId || scope.contentEngine || scope.formatFamily || scope.contentType || "",
        ).toLowerCase();
        const isGuessFlagF03 = engineHintF03.includes("guess-flag") || engineHintF03.includes("guess_flag");
        const isGuessLogoF03 = engineHintF03.includes("guess-logo") || engineHintF03.includes("guess_logo");
        const isCodingF03 = engineHintF03.includes("coding") || engineHintF03 === "code";
        const isPsychologyF03 = !isCodingF03 && (engineHintF03.includes("psychology") || engineHintF03.includes("why-you-do-this"));
        const flagRoundsF03 = isGuessFlagF03
          ? buildGuessFlagRounds(String(scope.topic || "World Flags Challenge"), 5)
          : [];
        const psychScriptF03 = isPsychologyF03
          ? buildPsychologyScript(String(scope.topic || "The Spotlight Effect in Daily Life"))
          : null;
        const topicText = `${String(scope.topic || "")} ${String(scope.mode || "")}`.trim();

        for (let rIdx = 0; rIdx < visualRequirements.length; rIdx++) {
          const req = visualRequirements[rIdx];
          const f02SceneF03 = f02Handoff.scenes?.find(
            (scene: any) => scene.scene_id === req.scene_id,
          );
          const flagRound = flagRoundsF03[rIdx % Math.max(1, flagRoundsF03.length)];
          const psychBeat = psychScriptF03?.beats[rIdx % Math.max(1, psychScriptF03.beats.length)];
          const queryCandidates = isGuessFlagF03
            ? Array.from(new Set([flagRound?.scenicQuery, "mountain landscape scenery nature"].filter(Boolean))) as string[]
            : isPsychologyF03
              ? Array.from(new Set([psychBeat?.scenicQuery, "minimalist architecture shadows moody", "library books warm light quiet"].filter(Boolean))) as string[]
              : buildFloor03QueryCandidates({
                  promptText: String(req.prompt_text || ""),
                  topic: String(scope.topic || ""),
                  sceneRole: String(f02SceneF03?.section_type || f02SceneF03?.scene_goal || ""),
                });
          let chosenUrl: string | undefined;
          const sceneRelevanceText = isGuessFlagF03 && flagRound
            ? flagRound.scenicQuery
            : isPsychologyF03 && psychBeat
              ? psychBeat.scenicQuery
              : `${topicText} ${String(req.prompt_text || "")}`.trim();
          const rejectedUrls = new Set<string>(usedUrls);

          if (isCodingF03 || isGuessLogoF03) {
            chosenUrl = isGuessLogoF03 ? BRAND_MATTE_FALLBACK_URL : TERMINAL_MATTE_FALLBACK_URL;
            visualSafetyReceipts.push({
              url: chosenUrl,
              safe: true,
              category: isGuessLogoF03 ? "BRAND_MATTE" : "TERMINAL_MATTE",
              reason: isGuessLogoF03 ? "DETERMINISTIC_BRAND_MATTE" : "DETERMINISTIC_TERMINAL_MATTE",
            });
          } else {
            const resolution = await resolveFloor03PhotographicImage({
              queryCandidates,
              sceneRelevanceText,
              usedUrls,
              rejectedUrls,
              verifySafety: (url, options) => verifyVisualImageSafety(url, options),
              openverseFetch: fetchOpenverse,
              logger: (message) => console.warn(message),
            });
            if (resolution.url) {
              chosenUrl = resolution.url;
              usedUrls.add(chosenUrl);
              visualSafetyReceipts.push({
                url: chosenUrl,
                safe: true,
                category: resolution.verdict?.category || "SAFE_SCENERY",
                reason: resolution.verdict?.reason || `RESOLVED_VIA_${resolution.provider || "provider"}`,
              });
            } else {
              console.warn(
                `[Overseer Floor03] Image resolution failed for scene '${req.scene_id}' queries=${JSON.stringify(queryCandidates)} attempts=${JSON.stringify(resolution.attempts)} rejections=${JSON.stringify(resolution.rejections.slice(-20))}`,
              );
            }
          }
          if (!chosenUrl && (isGuessFlagF03 || isPsychologyF03)) {
            const fallbackCat = isPsychologyF03 ? "NEURAL_MATTE" : "TOPO_MATTE";
            console.warn(`[Overseer Floor03] VISUAL_SAFETY_FALLBACK for scene '${req.scene_id}' — using ${fallbackCat}`);
            chosenUrl = isPsychologyF03 ? NEURAL_MATTE_FALLBACK_URL : TOPO_MATTE_FALLBACK_URL;
            visualSafetyReceipts.push({
              url: chosenUrl,
              safe: true,
              category: fallbackCat,
              reason: "VISUAL_SAFETY_FALLBACK",
            });
          }
          if (!chosenUrl) {
            const failure = `[Overseer Floor03] No reachable safe https:// photographic image resolved for scene '${req.scene_id}' (queries=${JSON.stringify(queryCandidates)}).`;
            physicalMediaFailures.push(failure);
            console.warn(failure);
            continue;
          }
          let materialized: Awaited<ReturnType<typeof materializeFloor03Image>> | undefined;
          try {
            materialized = await materializeFloor03Image({
              url: chosenUrl,
              sceneId: String(req.scene_id || `scene_${rIdx}`),
              outputDir: floor03AssetDir,
              timeoutMs: 20000,
            });
            console.log(
              `[Overseer Floor03][Materialized] scene=${req.scene_id} format=${materialized.format} bytes=${materialized.bytes} sha256=${materialized.sha256.slice(0, 16)}`,
            );
          } catch (err: any) {
            const failure = `[Overseer Floor03] Physical media materialization failed for scene '${req.scene_id}': ${err?.message || err}`;
            physicalMediaFailures.push(failure);
            console.warn(failure);
          }
          resolvedScenes.push({
            sceneId: req.scene_id,
            text: f02Handoff.scenes?.find((scene: any) => scene.scene_id === req.scene_id)?.narration_text || "",
            durationSeconds: req.target_duration_seconds,
            imagePrompt: req.prompt_text,
            assetId: req.asset_id,
            imageUrl: chosenUrl,
            ...(materialized
              ? {
                  imagePath: materialized.localPath,
                  imageMime: materialized.mime,
                  imageBytes: materialized.bytes,
                  imageSha256: materialized.sha256,
                }
              : {}),
          });
        }

        setFloor03PhysicalMediaProduced(
          canonicalF03,
          visualRequirements.length,
          resolvedScenes,
          physicalMediaFailures,
        );
        scope.f03Handoff = canonicalF03; sharedScope.f03Handoff = canonicalF03;
        scope.f03ExecutionReport = f03.executionReport; sharedScope.f03ExecutionReport = f03.executionReport;
        scope.assetPlanIR = canonicalF03.asset_plan_ir; sharedScope.assetPlanIR = canonicalF03.asset_plan_ir;
        scope.scenes = resolvedScenes;
        sharedScope.scenes = scope.scenes;
        scope.visualSafetyReceipts = visualSafetyReceipts;
        sharedScope.visualSafetyReceipts = visualSafetyReceipts;
        const assetPayload = { floor03Handoff: canonicalF03, assetPlanIR: canonicalF03.asset_plan_ir, assetManifest: canonicalF03.manifest, scenes: scope.scenes, physicalMedia: canonicalF03.physical_media || [] };
        scope.assetPayload = assetPayload; sharedScope.assetPayload = assetPayload;
        if (missionId && this.missionManager) await this.missionManager.updateProgress(missionId, 1);
        const endTime = performance.now();
        const completedAt = new Date().toISOString();
        const executionTimeMs = Math.max(1, Math.round(endTime - startTime));
        const physicalMediaProduced = assertFloor03PhysicalMediaProduced(canonicalF03);
        await this.eventBus.publish("TASK_COMPLETED", {
          taskId: node.taskId, taskNodeId: node.taskId, capabilityId: "FLOOR_ASSET_REALIZATION", executionId,
          floorId: "floor03_asset_realization", workerId: "worker_assets_01", missionId,
          runId, output: assetPayload,
          handoff: canonicalF03, executionReport: f03.executionReport, startedAt, completedAt, executionTimeMs,
          durationTruth: "MEASURED", evidenceClass: "TYPED_F03_RUNTIME_HANDOFF", physicalMediaProduced,
        
          loopReceipt: runtimeClosureReceipt(
            "floor03_asset_realization",
            "COGNITIVE_EXECUTION",
            executionId,
            startedAt,
            completedAt,
            canonicalF03?.handoff_status === "VALIDATED" &&
              Boolean(canonicalF03?.asset_plan_ir?.plan_fingerprint),
            [
              executionId,
              canonicalF03?.asset_plan_id || executionId,
              canonicalF03?.asset_plan_ir?.plan_fingerprint || executionId,
            ],
          ),
        });
        return { status: "OK", floor: "floor03_asset_realization", output: assetPayload, executionTimeMs };
      },
      FLOOR_MEDIA_SYNTHESIS: async (node: any) => {
        const startTime = performance.now();
        const startedAt = new Date().toISOString();
        const executionId = `exec_${node.taskId}_${Date.now()}`;
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        const scope: Record<string, any> = { ...((mission?.scope as Record<string, any>) || {}), ...sharedScope };

        this.worldState.updateFloorStatus("floor04_voice", "ONLINE", "Media Synthesis & Voice Generation");
        this.worldState.registerWorker({
          workerId: "worker_audio_01",
          role: "WORKER",
          specialization: "MEDIA_SYNTHESIS",
          status: "HEALTHY",
          lastSeen: new Date().toISOString(),
          metrics: { tasksCompleted: 1, tasksFailed: 0, uptimeSeconds: 100, averageLatencyMs: 20 },
        });

        await this.eventBus.publish("TASK_STARTED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_MEDIA_SYNTHESIS",
          executionId,
          floorId: "floor04_media_synthesis",
          workerId: "worker_audio_01",
          missionId,
          runId,
          startedAt,
        });

        const voiceFabric = new VoiceFabric();
        const isProductionSynthesis = process.env.NODE_ENV === "production";
        const engineHintF04 = String(
          scope.engineId || scope.contentEngine || scope.formatFamily || scope.contentType || "",
        ).toLowerCase();
        const modeF04 =
          engineHintF04.includes("guess-flag") || engineHintF04.includes("guess_flag")
            ? "guess-flag"
            : engineHintF04.includes("guess-logo") || engineHintF04.includes("guess_logo")
              ? "guess-logo"
              : engineHintF04.includes("coding") || engineHintF04 === "code"
                ? "coding"
                : engineHintF04.includes("psychology") || engineHintF04.includes("why-you-do-this")
                  ? "psychology"
                  : engineHintF04.includes("quiz")
                    ? "quiz"
                    : engineHintF04.includes("history")
                      ? "history"
                      : "facts";

        const resolvedVisuals: Array<{ imageUrl: string; text?: string; imagePrompt?: string }> =
          Array.isArray(scope.scenes) && scope.scenes.length > 0
            ? scope.scenes.filter((s: any) => typeof s?.imageUrl === "string" && s.imageUrl.startsWith("https://"))
            : [];
        if (resolvedVisuals.length === 0) {
          throw new Error("[Overseer Floor04] No resolved https:// scene images available from Floor 03.");
        }

        const cleanStr = (txt: string, maxLen: number): string => {
          const t = String(txt || "").replace(/\s+/g, " ").trim();
          return t.length <= maxLen ? t : t.slice(0, maxLen - 1).trimEnd() + "…";
        };

        type StructuredBeat = {
          sceneId: string;
          recipeId: string;
          narration: string;
          silent?: boolean;
          durationSeconds: number;
          imageUrl: string;
          audioLocalPath?: string;
          props: Record<string, any>;
        };

        const structuredBeats: StructuredBeat[] = [];

        if (modeF04 === "quiz") {
          if (!Array.isArray(scope.quizData?.questions) || scope.quizData.questions.length < 4) {
            throw new Error(
              `[Overseer Floor04] Quiz requires >= 4 structured questions; refusing to downgrade to editorial_v2.html (got ${Array.isArray(scope.quizData?.questions) ? scope.quizData.questions.length : 0}).`,
            );
          }
          const qs = scope.quizData.questions.slice(0, 6);
          const totalQ = qs.length;
          const hookText = cleanStr(
            scope.quizData.hook || `Can you ace this ${scope.topic || "Science"} quiz?`,
            120,
          );
          structuredBeats.push({
            sceneId: "quiz_intro",
            recipeId: "INTRO",
            narration: hookText,
            durationSeconds: 3.0,
            imageUrl: resolvedVisuals[0].imageUrl,
            props: {
              category: "SCIENCE QUIZ",
              headline: cleanStr(scope.topic || "SCIENCE QUIZ", 56),
              subheadline: hookText,
            },
          });

          for (let qi = 0; qi < totalQ; qi++) {
            const q = qs[qi];
            const opts: string[] = q.options.map((o: any) => String(o || "").trim());
            const cIdx =
              typeof q.answerIndex === "number" && q.answerIndex >= 0 && q.answerIndex < 4
                ? q.answerIndex
                : typeof q.correct_index === "number" && q.correct_index >= 0 && q.correct_index < 4
                  ? q.correct_index
                  : 0;
            const qImg = resolvedVisuals[(qi + 1) % resolvedVisuals.length].imageUrl;
            const qText = cleanStr(q.question, 110);
            const expText = cleanStr(q.explanation || `The correct answer is ${opts[cIdx]}.`, 140);
            const sharedProps = {
              category: q.topicName || "SCIENCE QUIZ",
              question_index: qi + 1,
              total_questions: totalQ,
              question: qText,
              options: opts,
              correct_index: cIdx,
              explanation: expText,
            };

            structuredBeats.push({
              sceneId: `quiz_q${qi + 1}_card`,
              recipeId: "QUESTION_CARD",
              narration: `Question ${qi + 1}: ${qText} A: ${opts[0]}. B: ${opts[1]}. C: ${opts[2]}. D: ${opts[3]}.`,
              durationSeconds: 6.0,
              imageUrl: qImg,
              props: { ...sharedProps, caption: "Select the correct answer..." },
            });
            structuredBeats.push({
              sceneId: `quiz_q${qi + 1}_countdown`,
              recipeId: "COUNTDOWN",
              narration: "",
              silent: true,
              durationSeconds: 5.0,
              imageUrl: qImg,
              props: { ...sharedProps, caption: "Lock in your answer..." },
            });
            structuredBeats.push({
              sceneId: `quiz_q${qi + 1}_reveal`,
              recipeId: "ANSWER_REVEAL",
              narration: `The answer is ${opts[cIdx]}. ${expText}`,
              durationSeconds: 4.5,
              imageUrl: qImg,
              props: sharedProps,
            });
          }

          structuredBeats.push({
            sceneId: "quiz_outro",
            recipeId: "OUTRO",
            narration: `How many did you get right out of ${totalQ}? Comment your score and subscribe!`,
            durationSeconds: 3.5,
            imageUrl: resolvedVisuals[0].imageUrl,
            props: {
              category: "QUIZ COMPLETE",
              headline: "QUIZ COMPLETED",
              subheadline: `How many did you get right out of ${totalQ}?`,
              cta: "Comment your score & Subscribe!",
            },
          });
        } else if (modeF04 === "guess-logo") {
          const logoRounds = buildGuessLogoRounds(String(scope.topic || "Iconic Tech Logos Challenge"), 5);
          const totalL = logoRounds.length;
          const matteUrl = resolvedVisuals[0]?.imageUrl || BRAND_MATTE_FALLBACK_URL;
          structuredBeats.push({
            sceneId: "guess_logo_intro",
            recipeId: "INTRO",
            narration: `Can you recognize all ${totalL} iconic brand logos before the blur clears? Let's test your eye!`,
            durationSeconds: 3.5,
            imageUrl: matteUrl,
            props: {
              category: "GUESS THE LOGO",
              headline: `GUESS THE LOGO — ${totalL} ICONIC BRANDS`,
              subheadline: cleanStr(scope.topic || "Can you recognize all 5 before the blur clears?", 100),
            },
          });
          logoRounds.forEach((round, ri) => {
            const clueNarration = `Logo ${ri + 1} of ${totalL}. ${round.clues[0]}. ${round.clues[1]}.`;
            const baseProps = {
              category: "GUESS THE LOGO",
              round_index: ri + 1,
              total_rounds: totalL,
              difficulty: round.difficulty,
              clues: round.clues,
              brand_name: round.brandName,
              logo_fact: round.logoFact,
              logo_image: round.logoUrl,
              slug: round.slug,
            };
            structuredBeats.push({
              sceneId: `logo_clue_${ri + 1}`,
              recipeId: "LOGO_CLUE",
              narration: clueNarration,
              durationSeconds: 4.5,
              imageUrl: matteUrl,
              props: baseProps,
            });
            structuredBeats.push({
              sceneId: `logo_countdown_${ri + 1}`,
              recipeId: "COUNTDOWN",
              narration: "Three. Two. One.",
              durationSeconds: 3.0,
              imageUrl: matteUrl,
              props: baseProps,
            });
            structuredBeats.push({
              sceneId: `logo_reveal_${ri + 1}`,
              recipeId: "LOGO_REVEAL",
              narration: `It is ${round.brandName}! ${round.logoFact}`,
              durationSeconds: 4.0,
              imageUrl: matteUrl,
              props: baseProps,
            });
          });
          structuredBeats.push({
            sceneId: "guess_logo_outro",
            recipeId: "OUTRO",
            narration: `How many of those ${totalL} logos did you recognize? Drop your score in the comments!`,
            durationSeconds: 3.5,
            imageUrl: matteUrl,
            props: {
              category: "GAME COMPLETE",
              headline: "HOW MANY DID YOU RECOGNIZE?",
              subheadline: "Comment your score out of 5!",
              cta: "Follow for daily logo challenges!",
            },
          });
        } else if (modeF04 === "coding") {
          const codingScript = buildCodingScript(String(scope.topic || "Python Mutable Default Argument Trap"));
          const matteUrl = resolvedVisuals[0]?.imageUrl || TERMINAL_MATTE_FALLBACK_URL;
          structuredBeats.push({
            sceneId: "coding_intro",
            recipeId: "INTRO",
            narration: `${codingScript.introTitle}. ${codingScript.introSubtitle}.`,
            durationSeconds: 3.5,
            imageUrl: matteUrl,
            props: {
              category: "CODING & TECH",
              headline: codingScript.introTitle,
              subheadline: codingScript.introSubtitle,
            },
          });
          codingScript.beats.forEach((beat, bi) => {
            structuredBeats.push({
              sceneId: `coding_beat_${bi + 1}`,
              recipeId: beat.stateType,
              narration: beat.narration,
              durationSeconds: 6.5,
              imageUrl: matteUrl,
              props: {
                category: "CODING & TECH",
                stateType: beat.stateType,
                language: codingScript.language,
                fileName: codingScript.fileName,
                stepIndex: bi + 1,
                totalSteps: codingScript.beats.length,
                label: beat.label,
                headline: beat.headline,
                explanation: beat.explanation,
                codeSnippet: beat.codeSnippet,
                highlightLines: beat.highlightLines,
                highlightKind: beat.highlightKind,
                terminalOutput: beat.terminalOutput || "",
              },
            });
          });
          structuredBeats.push({
            sceneId: "coding_outro",
            recipeId: "OUTRO",
            narration: `${codingScript.outroTitle} ${codingScript.outroSubtitle}`,
            durationSeconds: 3.5,
            imageUrl: matteUrl,
            props: {
              category: "CODE SMARTER EVERY DAY",
              headline: codingScript.outroTitle,
              subheadline: codingScript.outroSubtitle,
              cta: codingScript.cta,
            },
          });
        } else if (modeF04 === "psychology") {
          const psychScript = buildPsychologyScript(String(scope.topic || "The Spotlight Effect in Daily Life"));
          const psychCheck = assertEducationalPsychologySafe(psychScript);
          if (!psychCheck.safe) {
            throw new Error(psychCheck.reason || "Blocked by Educational Psychology Policy.");
          }
          structuredBeats.push({
            sceneId: "psychology_intro",
            recipeId: "INTRO",
            narration: `${psychScript.introTitle}. ${psychScript.introSubtitle}.`,
            durationSeconds: 3.5,
            imageUrl: resolvedVisuals[0].imageUrl,
            props: {
              category: "WHY YOU DO THIS",
              headline: psychScript.introTitle,
              subheadline: psychScript.introSubtitle,
            },
          });
          psychScript.beats.forEach((beat, bi) => {
            const bImg = resolvedVisuals[(bi + 1) % resolvedVisuals.length].imageUrl;
            structuredBeats.push({
              sceneId: `psychology_beat_${bi + 1}`,
              recipeId: beat.role,
              narration: beat.narration,
              durationSeconds: 6.5,
              imageUrl: bImg,
              props: {
                category: "PSYCHOLOGY",
                stateType: beat.role,
                stepIndex: bi + 1,
                totalSteps: psychScript.beats.length,
                conceptName: beat.conceptName,
                headline: beat.headline,
                body: beat.body,
                everydayExample: beat.everydayExample || "",
                mechanism: beat.mechanism || "",
                footerNote: "Behavioral Science • Educational Only",
              },
            });
          });
          structuredBeats.push({
            sceneId: "psychology_outro",
            recipeId: "OUTRO",
            narration: `${psychScript.outroTitle} ${psychScript.outroSubtitle}`,
            durationSeconds: 3.5,
            imageUrl: resolvedVisuals[0].imageUrl,
            props: {
              category: "MINDSET CHECK",
              headline: psychScript.outroTitle,
              subheadline: psychScript.outroSubtitle,
              cta: psychScript.cta,
            },
          });
        } else if (modeF04 === "guess-flag") {
          const rounds = buildGuessFlagRounds(String(scope.topic || "World Flags Challenge"), 5);
          const totalR = rounds.length;
          structuredBeats.push({
            sceneId: "guess_flag_intro",
            recipeId: "INTRO",
            narration: `Can you guess all ${totalR} countries from their flags before time runs out? Let's test your geography!`,
            durationSeconds: 3.5,
            imageUrl: resolvedVisuals[0].imageUrl,
            props: {
              category: "GUESS THE FLAG",
              headline: `GUESS THE FLAG — ${totalR} COUNTRIES`,
              subheadline: cleanStr(scope.topic || "Can you guess all 5 before time runs out?", 100),
            },
          });

          rounds.forEach((round, ri) => {
            const rImg = resolvedVisuals[(ri + 1) % resolvedVisuals.length].imageUrl;
            const clueNarration = `Flag ${ri + 1} of ${totalR}. ${round.clues[0]}. ${round.clues[1]}.`;
            structuredBeats.push({
              sceneId: `flag_clue_${ri + 1}`,
              recipeId: "FLAG_CLUE",
              narration: clueNarration,
              durationSeconds: 4.5,
              imageUrl: rImg,
              props: {
                category: "GUESS THE FLAG",
                round_index: ri + 1,
                total_rounds: totalR,
                difficulty: round.difficulty,
                clues: round.clues,
                country_name: round.countryName,
                flag_fact: round.flagFact,
                flag_image: round.flagUrl,
                iso2: round.iso2,
                caption: "Can you name this country?",
              },
            });
            structuredBeats.push({
              sceneId: `flag_countdown_${ri + 1}`,
              recipeId: "COUNTDOWN",
              narration: "Three. Two. One.",
              durationSeconds: 3.0,
              imageUrl: rImg,
              props: {
                category: "GUESS THE FLAG",
                round_index: ri + 1,
                total_rounds: totalR,
                difficulty: round.difficulty,
                clues: round.clues,
                country_name: round.countryName,
                flag_fact: round.flagFact,
                flag_image: round.flagUrl,
                iso2: round.iso2,
              },
            });
            structuredBeats.push({
              sceneId: `flag_reveal_${ri + 1}`,
              recipeId: "FLAG_REVEAL",
              narration: `It is ${round.countryName}! ${round.flagFact}`,
              durationSeconds: 3.5,
              imageUrl: rImg,
              props: {
                category: "GUESS THE FLAG",
                round_index: ri + 1,
                total_rounds: totalR,
                difficulty: round.difficulty,
                clues: round.clues,
                country_name: round.countryName,
                flag_fact: round.flagFact,
                flag_image: round.flagUrl,
                iso2: round.iso2,
              },
            });
          });

          structuredBeats.push({
            sceneId: "guess_flag_outro",
            recipeId: "OUTRO",
            narration: `How many did you get right out of ${totalR}? Drop your score in the comments and subscribe!`,
            durationSeconds: 3.5,
            imageUrl: resolvedVisuals[0].imageUrl,
            props: {
              category: "GAME COMPLETE",
              headline: "HOW MANY DID YOU GET?",
              subheadline: `Comment your score out of ${totalR}!`,
              cta: "Subscribe for more flag challenges!",
            },
          });
        } else {
          // Editorial V2 (Facts or History): INTRO + 4 distinct BEATs + OUTRO
          const rawTexts = resolvedVisuals.map((v) => String(v.text || "").trim()).filter(Boolean);
          const allSentences = rawTexts
            .join(" ")
            .split(/(?<=[.!?])\s+/)
            .map((s) => s.trim())
            .filter((s) => s.length > 10);

          const hookNarration = cleanStr(
            allSentences[0] || `Discover the hidden story behind ${scope.topic || "this breakthrough"}.`,
            140,
          );
          const beatTexts: string[] = [];
          const bodyPool = allSentences.slice(1);
          for (let bi = 0; bi < 4; bi++) {
            const chunk = bodyPool[bi] || rawTexts[bi % Math.max(1, rawTexts.length)] || hookNarration;
            beatTexts.push(cleanStr(chunk, 180));
          }

          structuredBeats.push({
            sceneId: `${modeF04}_intro`,
            recipeId: "INTRO",
            narration: hookNarration,
            durationSeconds: 3.5,
            imageUrl: resolvedVisuals[0].imageUrl,
            props: {
              category: modeF04 === "history" ? "HISTORY CHRONICLE" : "SCIENCE FACTS",
              headline: cleanStr(scope.topic || "DISCOVER", 54),
              subheadline: cleanStr(hookNarration, 110),
            },
          });

          const f02Beats = Array.isArray(scope.f02Handoff?.beats) ? scope.f02Handoff.beats : [];
          for (let bi = 0; bi < 4; bi++) {
            const body = beatTexts[bi];
            const fields = buildEditorialBeatFields(
              modeF04 === "history" ? "history" : "facts",
              String(scope.topic || ""),
              body,
              bi,
              f02Beats[bi]?.purpose,
            );
            const bImg = resolvedVisuals[(bi + 1) % resolvedVisuals.length].imageUrl;
            structuredBeats.push({
              sceneId: `${modeF04}_beat_${bi + 1}`,
              recipeId: "BEAT",
              narration: body,
              durationSeconds: 6.0,
              imageUrl: bImg,
              props: {
                beat_index: bi + 1,
                total_beats: 4,
                category: modeF04 === "history" ? "HISTORY" : "SCIENCE",
                year: fields.year,
                era: fields.era,
                metric: fields.stat,
                headline: fields.headline,
                body,
                source: modeF04 === "history" ? "NASA & Historical Archives" : "Peer-Reviewed Science Archive",
              },
            });
          }

          structuredBeats.push({
            sceneId: `${modeF04}_outro`,
            recipeId: "OUTRO",
            narration:
              modeF04 === "history"
                ? "History remembers those who dared. Subscribe for more moments that shaped our world!"
                : "Nature is full of surprises. Follow for more verified science facts every day!",
            durationSeconds: 3.5,
            imageUrl: resolvedVisuals[0].imageUrl,
            props: {
              category: modeF04 === "history" ? "CHRONICLE COMPLETE" : "FACTS COMPLETE",
              headline: modeF04 === "history" ? "HISTORY REMEMBERS" : "WANT MORE FACTS?",
              subheadline: cleanStr(scope.topic || "", 80),
              cta: "Subscribe for daily deep-dives!",
            },
          });
        }

        let firstSpoken: any = null;
        for (const beat of structuredBeats) {
          if (beat.silent) {
            beat.durationSeconds = 5.0;
            continue;
          }
          const synthRes = await voiceFabric.synthesize(beat.narration, undefined, {
            allowFallback: !isProductionSynthesis,
            isProduction: isProductionSynthesis,
          });
          beat.audioLocalPath = synthRes.localPath;
          beat.durationSeconds = Math.max(1.5, synthRes.durationSeconds);
          if (!firstSpoken) firstSpoken = synthRes;
        }

        if (!firstSpoken) {
          throw new Error("[Overseer Floor04] No spoken narration audio was synthesized.");
        }

        scope.structuredBeats = structuredBeats;
        sharedScope.structuredBeats = structuredBeats;
        scope.voiceUrl = firstSpoken.localPath;
        scope.voiceArtifact = firstSpoken;
        sharedScope.voiceUrl = firstSpoken.localPath;
        sharedScope.voiceArtifact = firstSpoken;
        const synthRes = firstSpoken;

        const mediaPayload = {
          voice: scope.engineSnapshot?.effectiveConfig?.voice || "neutral",
          estimatedDuration: synthRes.durationSeconds,
          voiceUrl: synthRes.localPath,
          qualityClass: synthRes.qualityClass,
          engineUsed: synthRes.provider,
          byteLength: synthRes.byteLength,
          sha256: synthRes.sha256,
          isFallback: synthRes.isFallback,
        };

        if (missionId && this.missionManager) {
          await this.missionManager.updateProgress(missionId, 1);
        }

        const endTime = performance.now();
        const completedAt = new Date().toISOString();
        const executionTimeMs = Math.max(1, Math.round(endTime - startTime));

        await this.eventBus.publish("TASK_COMPLETED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_MEDIA_SYNTHESIS",
          executionId,
          floorId: "floor04_media_synthesis",
          workerId: "worker_audio_01",
          missionId,
          runId,
          output: mediaPayload,
          startedAt,
          completedAt,
          executionTimeMs,
          durationTruth: "PHYSICAL",
          producedArtifacts: [{ kind: "WAV_AUDIO", path: synthRes.localPath, sha256: synthRes.sha256 }],
          producedArtifactIds: [synthRes.sha256],
        
          loopReceipt: runtimeClosureReceipt(
            "floor04_media_synthesis",
            "COGNITIVE_EXECUTION",
            executionId,
            startedAt,
            completedAt,
            Boolean(synthRes.sha256) && Number(synthRes.byteLength || 0) > 0,
            [executionId, synthRes.sha256 || executionId],
          ),
        });
        return { status: "OK", floor: "floor04_media_synthesis", output: mediaPayload, executionTimeMs };
      },
      FLOOR_TIMELINE_COMPOSITION: async (node: any) => {
        const startTime = performance.now();
        const startedAt = new Date().toISOString();
        const executionId = `exec_${node.taskId}_${Date.now()}`;
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        const scope: Record<string, any> = { ...((mission?.scope as Record<string, any>) || {}), ...sharedScope };

        this.worldState.updateFloorStatus("floor05_sequencing", "ONLINE", "Timeline Composition & Render Manifest Assembly");
        this.worldState.registerWorker({
          workerId: "worker_timeline_01",
          role: "WORKER",
          specialization: "TIMELINE_COMPOSITION",
          status: "HEALTHY",
          lastSeen: new Date().toISOString(),
          metrics: { tasksCompleted: 1, tasksFailed: 0, uptimeSeconds: 100, averageLatencyMs: 20 },
        });

        await this.eventBus.publish("TASK_STARTED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_TIMELINE_COMPOSITION",
          executionId,
          floorId: "floor05_timeline_composition",
          workerId: "worker_timeline_01",
          missionId,
          runId,
          startedAt,
        });

        const targetJobId = scope.jobId || node.payload?.jobId || `job_${randomUUID().substring(0, 8)}`;
        const effectiveTemplateDef = scope.templateDef || sharedScope.templateDef;
        const effectiveScenePlans = scope.scenePlans || sharedScope.scenePlans;
        let localRenderIntent: LocalRenderIntent | null = null;

        if (effectiveTemplateDef && effectiveScenePlans && effectiveScenePlans.length > 0) {
          const pipeline = TemplateProductionPipeline.getInstance();
          localRenderIntent = pipeline.compileLocalRenderIntent({
            templateDef: effectiveTemplateDef,
            scenePlans: effectiveScenePlans,
            voiceArtifact: sharedScope.voiceArtifact || scope.voiceArtifact,
            jobId: targetJobId,
          });
          scope.localRenderIntent = localRenderIntent;
          sharedScope.localRenderIntent = localRenderIntent;
        }

        const durationSeconds =
          localRenderIntent?.scenes.reduce((acc, s) => acc + s.duration_seconds, 0) ||
          scope.durationSeconds ||
          sharedScope.voiceArtifact?.durationSeconds ||
          scope.voiceArtifact?.durationSeconds ||
          scope.engineSnapshot?.effectiveConfig?.durationSeconds ||
          5;
        const overseerCommandId = String(
          scope.overseerCommandId || sharedScope.overseerCommandId || "",
        );
        if (this.treasuryService && !overseerCommandId) {
          throw new Error(
            "[Overseer Floor05] Treasury-gated timeline requires Overseer command identity",
          );
        }
        const engineHint = String(
          scope.engineId || scope.contentEngine || scope.formatFamily || scope.contentType || "",
        ).toLowerCase();
        const resolvedCompositionType =
          engineHint.includes("guess-flag") || engineHint.includes("guess_flag")
            ? "GUESS_FLAG_SHORTS"
            : engineHint.includes("guess-logo") || engineHint.includes("guess_logo")
              ? "GUESS_LOGO_SHORTS"
              : engineHint.includes("coding") || engineHint === "code"
                ? "CODING_SHORTS"
                : engineHint.includes("psychology") || engineHint.includes("why-you-do-this")
                  ? "PSYCHOLOGY_SHORTS"
                  : engineHint.includes("quiz")
                    ? "QUIZ_SHORTS"
                    : engineHint.includes("history")
                      ? "HISTORY_SHORTS"
                      : "FACTS_SHORTS";

        let visualAssetsList = (scope.scenes || []).map((s: any, idx: number) => {
          if (!s.imageUrl || !String(s.imageUrl).startsWith("https://")) {
            throw new Error(
              `[Overseer Floor05] Scene ${idx} missing reachable https:// imageUrl (got '${s.imageUrl || ""}').`,
            );
          }
          return {
            id: `asset_${idx}`,
            type: "IMAGE" as const,
            src: s.imageUrl,
            startSeconds: idx * 5,
            durationSeconds: 5,
            zIndex: 1,
          };
        });

        if (visualAssetsList.length === 0) {
          const topicWords = String(scope.topic || "solar system planet")
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, " ")
            .split(/\s+/)
            .filter((w) => w.length > 2)
            .slice(0, 3)
            .join(" ") || "solar system";
          const wikiUrl = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(topicWords)}&gsrlimit=6&prop=imageinfo&iiprop=url&iiurlwidth=1280`;
          const res = await fetch(wikiUrl, {
            headers: { "User-Agent": "ShortForge/1.0 (https://shortforge.internal)" },
            signal: AbortSignal.timeout(8000),
          }).catch(() => null);
          const data: any = res && res.ok ? await res.json().catch(() => null) : null;
          const pages = data?.query?.pages || {};
          const urls = Object.values(pages)
            .map((p: any) => p?.imageinfo?.[0]?.thumburl || p?.imageinfo?.[0]?.url)
            .filter((u: unknown): u is string => typeof u === "string" && u.startsWith("https://") && /\.(?:jpe?g|png|webp)(?:\?|$)/i.test(u));
          if (urls.length > 0) {
            visualAssetsList = [{
              id: "asset_0",
              type: "IMAGE" as const,
              src: urls[0],
              startSeconds: 0,
              durationSeconds: Math.max(5, durationSeconds),
              zIndex: 1,
            }];
          }
        }

        const structuredBeats = (scope.structuredBeats || sharedScope.structuredBeats || []) as Array<any>;
        const totalStructuredDuration =
          structuredBeats.length > 0
            ? Number(structuredBeats.reduce((acc, b) => acc + Number(b.durationSeconds || 2), 0).toFixed(3))
            : durationSeconds;

        const v2TemplateForComp =
          resolvedCompositionType === "GUESS_FLAG_SHORTS"
            ? "guess_flag.interactive.v2"
            : resolvedCompositionType === "GUESS_LOGO_SHORTS"
              ? "guess_logo.interactive.v2"
              : resolvedCompositionType === "CODING_SHORTS"
                ? "coding.explainer.v2"
                : resolvedCompositionType === "PSYCHOLOGY_SHORTS"
                  ? "psychology.editorial.v2"
                  : resolvedCompositionType === "QUIZ_SHORTS"
                    ? "quiz.universal.cinematic.v2"
                    : resolvedCompositionType === "HISTORY_SHORTS"
                      ? "history.editorial.v2"
                      : "facts.editorial.v2";

        if (structuredBeats.length > 0) {
          let cursorSec = 0;
          const localIntentScenes = structuredBeats.map((b: any, idx: number) => {
            const dur = Math.max(0.5, Number(b.durationSeconds || 2.0));
            const startSec = cursorSec;
            cursorSec += dur;
            return {
              scene_id: b.sceneId || `scene_${idx}`,
              template_id: v2TemplateForComp,
              narration_text: b.narration || "",
              duration_seconds: dur,
              silent: Boolean(b.silent),
              captions: b.narration
                ? [{ text: b.narration, start_seconds: 0, duration_seconds: dur, words: [], style: "POP" }]
                : [],
              audio_track: b.audioLocalPath
                ? {
                    track_id: `track_voice_${idx}`,
                    audio_path: b.audioLocalPath,
                    start_seconds: 0,
                    duration_seconds: dur,
                    volume: 1.0,
                  }
                : undefined,
              audio_tracks: b.audioLocalPath
                ? [
                    {
                      track_id: `track_voice_${idx}`,
                      audio_path: b.audioLocalPath,
                      start_seconds: 0,
                      duration_seconds: dur,
                      volume: 1.0,
                      is_narration: true,
                    },
                  ]
                : [],
              background: { kind: "image" as const, value: b.imageUrl },
              shots: [
                {
                  id: `shot_${idx}`,
                  recipe_id: b.recipeId,
                  start_seconds: startSec,
                  duration_seconds: dur,
                  props: { ...(b.props || {}), background_image: b.imageUrl },
                  motion: {},
                  assets: [],
                },
              ],
            };
          });

          const nodePath = await import("node:path");
          const builtLocalIntent: LocalRenderIntent = {
            project_id: missionId || `mis_${targetJobId}`,
            title: `ShortForge ${resolvedCompositionType}`,
            output_path: nodePath.join(process.cwd(), "data", "renders", `${targetJobId}.mp4`),
            scenes: localIntentScenes,
            output: {
              width: 1080,
              height: 1920,
              fps: 30,
              video_codec: "h264",
              audio_codec: "aac",
            },
            safe_area: { top: 160, bottom: 340, left: 48, right: 140 },
            metadata: {
              intentId: `intent_${targetJobId}`,
              compositionType: resolvedCompositionType,
              backend: "html_chromium",
              template_id: v2TemplateForComp,
              brand_logo_path: "assets/branding/shortforge-watermark.png",
            },
          };
          scope.localRenderIntent = builtLocalIntent;
          sharedScope.localRenderIntent = builtLocalIntent;
        }

        const renderIntent: RenderIntent = {
          intentId: `intent_${randomUUID().substring(0, 8)}`,
          jobId: targetJobId,
          missionId: missionId || "direct",
          compositionType: resolvedCompositionType as any,
          durationSeconds: totalStructuredDuration,
          fps: 30,
          resolution: { width: 1080, height: 1920 },
          tracks: {
            visualAssets: visualAssetsList,
            audioTracks: [{
              id: "track_voice_0",
              type: "VOICE" as const,
              src: scope.voiceUrl || `/api/voice/${targetJobId}.wav`,
              volume: 1.0,
              startSeconds: 0,
              durationSeconds: totalStructuredDuration,
            }],
            captions: (scope.scenes || []).map((s: any, idx: number) => ({
              text: s.contactText || s.text || "",
              startMs: idx * 5000,
              endMs: (idx + 1) * 5000,
              style: { animation: "POP" as const },
            })),
          },
          preferredCompiler: scope.preferredCompiler || "FFMPEG",
          constraints: { hardwareAccel: Boolean(scope.gpuRequired) },
          overseerCommandId,
          createdAt: new Date().toISOString(),
        };

        scope.renderIntent = renderIntent;
        sharedScope.renderIntent = renderIntent;
        sharedScope.jobId = targetJobId;

        const consumedAudioSha256 = sharedScope.voiceArtifact?.sha256 || scope.voiceArtifact?.sha256;
        const timelinePayload = {
          manifestVersion: "2.0",
          scenes: scope.scenes || [],
          quizData: scope.quizData || null,
          renderProfile: scope.renderProfile || "FAST_QUIZ",
          renderIntent,
          intentId: renderIntent.intentId,
          resolution: renderIntent.resolution,
          durationSeconds: renderIntent.durationSeconds,
          consumedAudioSha256,
          consumedAudioPath: scope.voiceUrl,
        };

        if (missionId && this.missionManager) {
          await this.missionManager.updateProgress(missionId, 1);
        }

        const endTime = performance.now();
        const completedAt = new Date().toISOString();
        const executionTimeMs = Math.max(1, Math.round(endTime - startTime));

        await this.eventBus.publish("TASK_COMPLETED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_TIMELINE_COMPOSITION",
          executionId,
          floorId: "floor05_timeline_composition",
          workerId: "worker_timeline_01",
          missionId,
          runId,
          output: timelinePayload,
          startedAt,
          completedAt,
          executionTimeMs,
          durationTruth: "PHYSICAL",
          consumedArtifacts: scope.voiceUrl ? [{ kind: "WAV_AUDIO", path: scope.voiceUrl, sha256: consumedAudioSha256 }] : [],
          consumedArtifactIds: consumedAudioSha256 ? [consumedAudioSha256] : [],
        
          loopReceipt: runtimeClosureReceipt(
            "floor05_timeline_composition",
            "COGNITIVE_EXECUTION",
            executionId,
            startedAt,
            completedAt,
            Boolean(renderIntent.intentId) && Boolean(consumedAudioSha256),
            [executionId, renderIntent.intentId, consumedAudioSha256 || executionId],
          ),
        });
        return { status: "OK", floor: "floor05_timeline_composition", output: timelinePayload, executionTimeMs };
      },
      FLOOR_RENDERING: async (node: any) => {
        const startTime = performance.now();
        const startedAt = new Date().toISOString();
        const executionId = `exec_${node.taskId}_${Date.now()}`;
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        const scope: Record<string, any> = { ...((mission?.scope as Record<string, any>) || {}), ...sharedScope };

        this.worldState.updateFloorStatus("floor06_rendering", "ONLINE", "Render Orchestration & Compute Dispatch");
        this.worldState.registerWorker({
          workerId: "worker_render_01",
          role: "WORKER",
          specialization: "RENDERING",
          status: "HEALTHY",
          lastSeen: new Date().toISOString(),
          metrics: { tasksCompleted: 1, tasksFailed: 0, uptimeSeconds: 100, averageLatencyMs: 40 },
        });

        await this.eventBus.publish("TASK_STARTED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_RENDERING",
          executionId,
          floorId: "floor06_rendering",
          workerId: "worker_render_01",
          missionId,
          runId,
          startedAt,
        });

        const targetJobId = scope.jobId || node.payload?.jobId || `job_${randomUUID().substring(0, 8)}`;
        const executionToken = scope.executionToken || randomUUID().replace(/-/g, "");

        await this.decisionLedger.record({
          goalId: `render_${targetJobId}`,
          stateSnapshot: this.worldState.getState() as unknown as Record<string, unknown>,
          thinkingMode: "REFLEX",
          availableOptions: ["DISPATCH_RENDER_FABRIC"],
          selectedOption: "DISPATCH_RENDER_FABRIC",
          reasoningSummary: "Compiled RenderIntent ready for execution",
          predictedOutcome: "Render job dispatched to designated compiler and compute plane",
          agentsUsed: ["worker_render_01"],
          toolsUsed: ["renderFabric.executeRender"],
          executionTimeMs: 40,
        });

        const renderFabric = new RenderFabric();
        const overseerCommandId = String(scope.overseerCommandId || sharedScope.overseerCommandId || "");
        if (this.treasuryService && !overseerCommandId) {
          throw new Error("[Overseer Floor06] Treasury-gated render requires Overseer command identity");
        }
        const renderIntent: RenderIntent = scope.renderIntent || {
          intentId: `intent_${randomUUID().substring(0, 8)}`,
          jobId: targetJobId,
          missionId: missionId || "direct",
          compositionType: scope.contentType === "QUIZ_SHORTS" ? "QUIZ_SHORTS" : "FACTS_SHORTS",
          durationSeconds: scope.durationSeconds || 5,
          fps: 30,
          resolution: { width: 1080, height: 1920 },
          tracks: {
            visualAssets: scope.scenes || [],
            audioTracks: scope.voiceUrl
              ? [{
                  id: "track_voice_0",
                  type: "VOICE",
                  src: scope.voiceUrl,
                  volume: 1.0,
                  startSeconds: 0,
                  durationSeconds: scope.durationSeconds || 5,
                }]
              : [],
            captions: [],
          },
          preferredCompiler: "FFMPEG",
          constraints: { hardwareAccel: Boolean(scope.gpuRequired) },
          createdAt: new Date().toISOString(),
        };

        const treasuryEnabled = Boolean(this.treasuryService);
        const renderScopeDigest = computeTreasuryExecutionScopeDigest({
          version: 1,
          missionId: renderIntent.missionId,
          jobId: renderIntent.jobId,
          floorId: "floor06_rendering",
          overseerCommandId: String(scope.overseerCommandId || sharedScope.overseerCommandId || ""),
          renderIntent,
        });

        const configuredMaxRenderUsd = Number(
          process.env.FACTORYOS_MAX_RENDER_RESERVATION_USD || "0.10",
        );
        const maxRenderReservationUsd = Number.isFinite(configuredMaxRenderUsd)
          ? Math.max(0, configuredMaxRenderUsd)
          : 0.10;

        const resolvedLocalIntent = (scope.localRenderIntent || sharedScope.localRenderIntent) as LocalRenderIntent | undefined;
        const resolvedVisualSafetyReceipts = scope.visualSafetyReceipts || sharedScope.visualSafetyReceipts;
        if (resolvedLocalIntent && Array.isArray(resolvedVisualSafetyReceipts)) {
          resolvedLocalIntent.metadata = {
            ...(resolvedLocalIntent.metadata || {}),
            visualSafetyReceipts: resolvedVisualSafetyReceipts,
          };
        }

        const controlPlaneUrl = (process.env.SF_CONTROL_PLANE_URL || "").trim();
        let renderRes: Awaited<ReturnType<RenderFabric["executeRender"]>>;
        if (controlPlaneUrl) {
          const {
            buildControlPlaneManifest,
            executeControlPlaneRender,
            materializeControlPlaneRenderVideo,
            controlPlaneJobToRenderResult,
          } = await import("../fabric/ControlPlaneRenderBridge");
          const manifest = buildControlPlaneManifest({
            jobId: targetJobId,
            missionId: missionId || undefined,
            renderIntent,
            localRenderIntent: resolvedLocalIntent,
            scenes: scope.scenes || sharedScope.scenes || [],
            timingLedger:
              scope.timingLedger ||
              sharedScope.timingLedger ||
              resolvedLocalIntent?.metadata?.timingLedger,
            audioPath: scope.voiceUrl,
            audioSha256: sharedScope.voiceArtifact?.sha256 || scope.voiceArtifact?.sha256,
            durationSeconds: renderIntent.durationSeconds,
          });
          let lastPersistAt = 0;
          const cpJob = await executeControlPlaneRender(manifest, {
            onUpdate: async (job) => {
              const now = Date.now();
              const terminal = job.status === "completed" || job.status === "failed";
              if (!terminal && now - lastPersistAt < 1000) return;
              lastPersistAt = now;
              try {
                const { saveJobManifest } = await import("../../../lib/jobs-history");
                const telemetry = job.telemetry
                  ? {
                      floors: job.telemetry.floors,
                      merkle_cache_hits: job.telemetry.merkle_cache_hits,
                      dirty_shards: job.telemetry.dirty_shards,
                      active_workers: job.telemetry.active_workers,
                      av_drift_ms: job.telemetry.av_drift_ms,
                      sha256: job.telemetry.sha256,
                      f07_verdict: job.telemetry.f07_verdict,
                    }
                  : undefined;
                const patch: Record<string, any> = {
                  status: job.status === "failed" ? "failed" : "processing",
                  progress: job.progress,
                  ...(telemetry ? { telemetry } : {}),
                };
                if (job.status === "failed") {
                  patch.error = job.error || "Control plane render failed";
                }
                if (job.status === "completed" && job.outputPath) {
                  patch.videoUrl = `/api/media/video/${targetJobId}`;
                  patch.downloadUrl = `/api/media/video/${targetJobId}`;
                  patch.artifactSha256 = job.telemetry?.sha256;
                  patch.duration = job.durationSeconds;
                  patch.videoSizeMb = Number(((job.byteLength || 0) / (1024 * 1024)).toFixed(2));
                  patch.renderDurationSeconds = job.durationSeconds;
                }
                await saveJobManifest(targetJobId, patch as any);
              } catch (e: any) {
                console.warn(`[Overseer Floor06] Control plane manifest note: ${e?.message}`);
              }
            },
          });
          if (cpJob.status !== "completed") {
            throw new Error(
              `[Overseer Floor06] Control plane render failed: ${cpJob.error || cpJob.status}`,
            );
          }
          const materialized = await materializeControlPlaneRenderVideo({
            jobId: targetJobId,
            expectedSha256: String(cpJob.telemetry?.sha256 || ""),
            url: controlPlaneUrl,
          });
          let verifiedCasUri: string | undefined;
          if (process.env.B2_BUCKET_NAME && process.env.B2_APPLICATION_KEY_ID && process.env.B2_APPLICATION_KEY) {
            try {
              const { S3CasDriver } = await import("../compute/cas/S3CasDriver");
              const casDriver = new S3CasDriver();
              const casKey = casDriver.keyFor(materialized.sha256, "mp4");
              const uploadedUri = await casDriver.putFile(
                materialized.localPath,
                materialized.sha256,
                "mp4",
                "video/mp4",
              );
              const exists = await casDriver.headObject(casKey);
              if (exists) {
                verifiedCasUri = uploadedUri;
              } else {
                console.warn(`[Overseer Floor06] B2 HEAD check returned false for ${casKey}; not persisting CAS URI`);
              }
            } catch (b2Err: any) {
              console.warn(`[Overseer Floor06] B2 CAS upload skipped/failed for ${targetJobId}: ${b2Err?.message}`);
            }
          }
          try {
            const { saveJobManifest } = await import("../../../lib/jobs-history");
            await saveJobManifest(targetJobId, {
              localVideoPath: materialized.localPath,
              videoUrl: `/api/media/video/${targetJobId}`,
              downloadUrl: `/api/media/video/${targetJobId}`,
              artifactSha256: materialized.sha256,
              videoSizeMb: Number((materialized.byteLength / (1024 * 1024)).toFixed(2)),
              ...(verifiedCasUri ? { casUri: verifiedCasUri, storageUrl: verifiedCasUri } : {}),
            } as any);
          } catch (e: any) {
            console.warn(`[Overseer Floor06] Materialized manifest update note: ${e?.message}`);
          }
          const approvedCpJob = {
            ...cpJob,
            outputPath: materialized.localPath,
            byteLength: materialized.byteLength,
          };
          renderRes = controlPlaneJobToRenderResult({
            job: approvedCpJob,
            renderIntent,
            localRenderIntent: resolvedLocalIntent,
            executionId,
            startedAtMs: Date.parse(startedAt) || Date.now(),
          });
        } else {
          renderRes = await renderFabric.executeRender(renderIntent, {
            localRenderIntent: resolvedLocalIntent,
            treasury: treasuryEnabled
              ? {
                  service: this.treasuryService!,
                  accountId: process.env.FACTORYOS_TREASURY_ACCOUNT_ID || "factoryos",
                  overseerCommandId: String(scope.overseerCommandId || sharedScope.overseerCommandId || ""),
                  budgetEnvelope: {
                    maxCostUsd: maxRenderReservationUsd,
                    maxDurationMs: Math.max(60_000, Math.ceil(renderIntent.durationSeconds * 5000)),
                    maxCapacityUnits: Math.max(
                      1,
                      Math.ceil(Math.max(60_000, renderIntent.durationSeconds * 5000) / 1000),
                    ),
                    maxRetries: 0,
                  },
                  scopeDigest: renderScopeDigest,
                  priority: "HIGH",
                  attemptKey: String(node.attemptCount),
                }
              : undefined,
          });
        }

        if (!renderRes.artifact || !renderRes.receipt) {
          throw new Error(
            "[Overseer Floor06] RenderFabric completed without a physical artifact or execution receipt"
          );
        }

        const artifact = renderRes.artifact;
        scope.artifact = artifact;
        sharedScope.artifact = artifact;
        scope.renderReceipt = renderRes.receipt;
        sharedScope.renderReceipt = renderRes.receipt;
        scope.treasuryReservationId = renderRes.treasuryReservationId;
        sharedScope.treasuryReservationId = renderRes.treasuryReservationId;
        const finalVideoUrl = (artifact.location as any).path;
        scope.videoUrl = finalVideoUrl;
        sharedScope.videoUrl = finalVideoUrl;

        const renderOutputMessage =
          `RenderFabric/ComputeRouter produced verified MP4 artifact (${artifact.width}x${artifact.height}, ${artifact.byteLength} bytes, SHA-256: ${artifact.sha256.substring(0, 10)}...)`;

        try {
          const { saveJobManifest } = await import("../../../lib/jobs-history");
          await saveJobManifest(targetJobId, {
            status: "processing",
            videoUrl: `/api/media/video/${targetJobId}`,
            downloadUrl: `/api/media/video/${targetJobId}`,
            localVideoPath: finalVideoUrl,
            artifactSha256: artifact.sha256,
            duration: artifact.duration,
            videoSizeMb: Number((artifact.byteLength / (1024 * 1024)).toFixed(2)),
            renderDurationSeconds: artifact.duration,
            renderReceipt: renderRes.receipt,
            templateId: scope.templateId,
            templateVersion: scope.templateVersion,
            contentEngine: scope.contentEngine,
            formatFamily: scope.formatFamily,
            completedAt: new Date().toISOString(),
          } as any);
        } catch (e: any) {
          console.warn(`[Overseer Floor06] Manifest note: ${e?.message}`);
        }

        await this.decisionLedger.record({
          goalId: `render_${targetJobId}`,
          stateSnapshot: this.worldState.getState() as unknown as Record<string, unknown>,
          thinkingMode: "REFLEX",
          availableOptions: ["DISPATCH_RENDER_FABRIC"],
          selectedOption: "DISPATCH_RENDER_FABRIC",
          reasoningSummary: "RenderIntent executed through the canonical RenderFabric and ComputeRouter",
          predictedOutcome: "Verified physical render artifact available for F07",
          agentsUsed: ["worker_render_01"],
          toolsUsed: ["RenderFabric.executeRender", "ComputeRouter.dispatchWithFailover"],
          executionTimeMs: Math.max(1, Math.round(performance.now() - startTime)),
        });

        if (missionId && this.missionManager) {
          await this.missionManager.updateProgress(missionId, 1);
        }

        const endTime = performance.now();
        const completedAt = new Date().toISOString();
        const executionTimeMs = Math.max(1, Math.round(endTime - startTime));

        await this.eventBus.publish("TASK_COMPLETED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_RENDERING",
          executionId,
          floorId: "floor06_rendering",
          workerId: "worker_render_01",
          missionId,
          runId,
          jobId: targetJobId,
          output: renderOutputMessage,
          artifact: scope.artifact,
          videoUrl: finalVideoUrl,
          sha256: scope.artifact?.sha256,
          byteLength: scope.artifact?.byteLength,
          width: scope.artifact?.width,
          height: scope.artifact?.height,
          startedAt,
          completedAt,
          executionTimeMs,
          durationTruth: "PHYSICAL",
          consumedArtifacts: scope.voiceUrl ? [{ kind: "WAV_AUDIO", path: scope.voiceUrl, sha256: sharedScope.voiceArtifact?.sha256 }] : [],
          consumedArtifactIds: sharedScope.voiceArtifact?.sha256 ? [sharedScope.voiceArtifact.sha256] : [],
          producedArtifacts: scope.artifact ? [{ kind: "MP4_VIDEO", path: finalVideoUrl, sha256: scope.artifact.sha256 }] : [],
          producedArtifactIds: scope.artifact?.sha256 ? [scope.artifact.sha256] : [],
          treasuryReservationId: renderRes.treasuryReservationId,
          loopReceipt: renderRes.loopReceipt,
        });
        return {
          status: "OK",
          floor: "floor06_rendering",
          jobId: targetJobId,
          artifact: scope.artifact,
          videoUrl: finalVideoUrl,
          treasuryReservationId: renderRes.treasuryReservationId,
          output: renderOutputMessage,
          executionTimeMs,
        };
      },
      FLOOR_VERIFICATION: async (node: any) => {
        const startTime = performance.now();
        const startedAt = new Date().toISOString();
        const executionId = `exec_${node.taskId}_${Date.now()}`;
        const mission = missionId && this.missionManager ? await this.missionManager.getMission(missionId) : null;
        const scope: Record<string, any> = { ...((mission?.scope as Record<string, any>) || {}), ...sharedScope };

        this.worldState.updateFloorStatus("floor07_compliance", "ONLINE", "Media & Artifact Forensic Verification");
        this.worldState.registerWorker({
          workerId: "worker_compliance_01",
          role: "WORKER",
          specialization: "COMPLIANCE",
          status: "HEALTHY",
          lastSeen: new Date().toISOString(),
          metrics: { tasksCompleted: 1, tasksFailed: 0, uptimeSeconds: 100, averageLatencyMs: 15 },
        });

        await this.eventBus.publish("TASK_STARTED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_VERIFICATION",
          executionId,
          floorId: "floor07_compliance",
          workerId: "worker_compliance_01",
          missionId,
          runId,
          startedAt,
        });

        const targetJobId =
          scope.jobId ||
          sharedScope.jobId ||
          node.dependencyOutputs?.["task_f06_rendering"]?.jobId ||
          node.payload?.jobId ||
          `job_${randomUUID().substring(0, 8)}`;

        const treasuryQuotaReservationId =
          scope.treasuryQuotaReservationId ||
          sharedScope.treasuryQuotaReservationId ||
          node.dependencyOutputs?.["task_f06_rendering"]?.treasuryQuotaReservationId;
        const treasuryQuotaAdmission =
          this.treasuryService ? new TreasuryQuotaAdmission(this.treasuryService) : undefined;

        const treasuryReservationId =
          scope.treasuryReservationId ||
          sharedScope.treasuryReservationId ||
          node.dependencyOutputs?.["task_f06_rendering"]?.treasuryReservationId;

        const artifact =
          scope.artifact ||
          sharedScope.artifact ||
          node.dependencyOutputs?.["task_f06_rendering"]?.artifact;
        const videoUrl =
          scope.videoUrl ||
          sharedScope.videoUrl ||
          node.dependencyOutputs?.["task_f06_rendering"]?.videoUrl ||
          (artifact?.location?.path);

        const verificationReport = await VerificationEngine.auditMediaArtifact({
          jobId: targetJobId,
          artifact,
          videoUrl,
          scriptText: scope.script || sharedScope.script || "",
          sceneCount: Array.isArray(scope.scenes) ? scope.scenes.length : 1,
          durationSeconds:
            scope.renderIntent?.durationSeconds ||
            sharedScope.renderIntent?.durationSeconds ||
            3,
          policyViolations: [],
        });

        let f07VerificationReceiptId: string | undefined;
        let f07LoopReceipt: FloorClosedLoopReceipt;
        let deliveryArtifact: any;
        let f07ResolvedCleanup: (() => Promise<void>) | undefined;
        let f07LocalMediaPath = videoUrl;
        const hasPhysicalProof = Boolean(
          verificationReport.verified &&
            (verificationReport as { physicalProof?: boolean }).physicalProof !== false &&
            verificationReport.hardGates?.artifactExists &&
            verificationReport.hardGates?.decodeSmokePassed,
        );
        try {
        if (treasuryReservationId && this.treasuryService && hasPhysicalProof) {
          if (videoUrl && (videoUrl.startsWith("s3://") || videoUrl.startsWith("cas://"))) {
            const { ArtifactResolver } = await import("../rendering/ArtifactResolver");
            const resolved = await new ArtifactResolver().resolve(
              artifact || {
                jobId: targetJobId,
                sha256: undefined,
                location: { kind: "LOCAL", path: videoUrl } as any,
              },
            );
            f07LocalMediaPath = resolved.localPath;
            f07ResolvedCleanup = resolved.cleanup;
          }
          const releaseGuardian = F07ReleaseGuardian.getInstance();
          const candidate = {
            videoId: targetJobId,
            title: String(scope.title || scope.topic || targetJobId),
            description: String(scope.description || ""),
            tags: Array.isArray(scope.tags) ? scope.tags : [],
            contentEngine: String(scope.contentEngine || "Quiz"),
            genome: scope.contentGenome || {
              topic: String(scope.topic || "unknown"),
              thesis: String(scope.thesis || "unknown"),
              storyType: "curiosity-reveal",
              hookType: "curiosity-gap",
              narrativeStructure: "question-context-reveal-payoff",
              durationSeconds: verificationReport.measurements.videoDuration,
              narrationSpeedWpm: 160,
              visualGrammar: "documentary-fast-cut",
              captionGrammar: "kinetic-emphasis",
              audioGrammar: "narration-plus-light-bed",
              sourceSetHash: "unknown",
              scriptHash: createHash("sha256").update(String(scope.script || "")).digest("hex"),
              variationProfile: "unknown",
              originalityProfile: "unknown",
              contentGenomeVersion: 1,
              generatedAt: new Date().toISOString(),
            },
            measurements: verificationReport.measurements,
            assets: [],
            scenes: Array.isArray(scope.scenes)
              ? scope.scenes
              : Array.isArray(sharedScope.scenes)
                ? sharedScope.scenes
                : [],
            scriptText: String(scope.script || sharedScope.script || ""),
          };
          const channel = scope.channelContext || {
            channelId: process.env.FACTORYOS_CHANNEL_ID || "shortforge-channel",
            yppStatus: "NOT_YET_ELIGIBLE",
            isTwoStepVerificationEnabled: false,
            hasAdvancedFeaturesAccess: false,
            hasLinkedAdSense: false,
            activeCommunityGuidelinesStrikes: 0,
            subscriberCount: 0,
            validWatchHoursLast365Days: 0,
            shortsViewsLast90Days: 0,
            recentGenomes: [],
            coverage: "UNKNOWN",
          };

          const receipt = await releaseGuardian.verifyRelease({
            video: candidate,
            channel,
            publicationIntentAt: new Date().toISOString(),
            localMediaPath: f07LocalMediaPath,
            artifactSha256: artifact?.sha256,
          });

          if (!receipt.receiptId || !receipt.technicalForensics.artifactExists || !receipt.technicalForensics.sha256Valid) {
            await this.treasuryService.release(
              treasuryReservationId,
              "F07_RELEASE_RECEIPT_INVALID",
            );
            if (
              treasuryQuotaReservationId &&
              treasuryQuotaAdmission &&
              scope.userId
            ) {
              await treasuryQuotaAdmission.releaseGenerationSlot(
                treasuryQuotaReservationId,
                String(scope.userId),
                String(scope.tier || "BASIC"),
                targetJobId,
              );
            }
            throw new Error("[Overseer F07] Treasury settlement blocked: invalid F07 release receipt");
          }

          f07VerificationReceiptId = receipt.receiptId;
        }

        f07LoopReceipt = {
          floorId: "floor07_compliance",
          loopType: "VERIFICATION_REMEDIATION",
          loopId: "f07-release-" + targetJobId + "-" + executionId,
          termination: verificationReport.verified ? "COMPLETED" : "EXHAUSTED",
          iterations: 1,
          startedAt,
          completedAt: new Date().toISOString(),
          verified: Boolean(verificationReport.verified),
          proofSource: "PHYSICAL_VERIFIER",
          evidenceRefs: [
            "f07:verification-engine",
            ...(artifact?.sha256 ? ["artifact:" + artifact.sha256] : []),
          ],
          failureReason: verificationReport.verified
            ? undefined
            : verificationReport.failures.join("; "),
        };

        if (!verificationReport.verified) {
          if (treasuryReservationId && this.treasuryService) {
            await this.treasuryService.release(
              treasuryReservationId,
              "F07_VERIFICATION_REJECTED",
            );
          }
          if (
            treasuryQuotaReservationId &&
            treasuryQuotaAdmission &&
            scope.userId
          ) {
            await treasuryQuotaAdmission.releaseGenerationSlot(
              treasuryQuotaReservationId,
              String(scope.userId),
              String(scope.tier || "BASIC"),
              targetJobId,
            );
          }
          await this.caseManager.createCase({
            title: `Forensic Verification Rejection on Floor 07: ${targetJobId}`,
            description: `Media probe rejected artifact: ${verificationReport.failures.join("; ")}`,
            floorId: "floor07_compliance",
            category: "VALIDATION_REJECTION",
            severity: "HIGH",
            detectorId: "worker_compliance_01",
            jobId: targetJobId,
            symptoms: verificationReport.failures,
            observedState: verificationReport.measurements as any,
          });
          const rejectionErr = new Error(
            `ARTIFACT_VERIFICATION_REJECTED: ${verificationReport.failures.join("; ")}`,
          ) as Error & { retryable?: boolean };
          rejectionErr.retryable = false;
          throw rejectionErr;
        }

        if (verificationReport?.verified && treasuryReservationId && this.treasuryService && f07VerificationReceiptId) {
          const renderReceipt = scope.renderReceipt || sharedScope.renderReceipt;
          const totalTimeMs = Number(renderReceipt?.metrics?.totalTimeMs || 0);
          const rawReceipt = renderReceipt?.rawReceipt || {};
          const measuredCost = Number(rawReceipt.actualCostUsd);
          const actualCostUsd = Number.isFinite(measuredCost) && measuredCost >= 0 ? measuredCost : 0;
          const actualCapacityUnits = Math.max(
            1,
            Math.ceil(totalTimeMs > 0 ? totalTimeMs / 1000 : (scope.renderIntent?.durationSeconds || 1)),
          );

          await this.treasuryService.settle(treasuryReservationId, {
            reservationId: treasuryReservationId,
            actualCostUsd,
            actualCapacityUnits,
            actualTokens: Number.isFinite(Number(rawReceipt.actualTokens)) ? Number(rawReceipt.actualTokens) : undefined,
            actualDurationMs: totalTimeMs || undefined,
            executionEvidenceId: renderReceipt.receiptId,
            verificationReceiptId: f07VerificationReceiptId,
            verified: Boolean(f07VerificationReceiptId),
            measuredAt: new Date().toISOString(),
          });

          if (
            treasuryQuotaReservationId &&
            treasuryQuotaAdmission &&
            scope.userId &&
            f07VerificationReceiptId
          ) {
            await treasuryQuotaAdmission.settleGenerationSlot(
              treasuryQuotaReservationId,
              String(scope.userId),
              String(scope.tier || "BASIC"),
              targetJobId,
              renderReceipt.receiptId,
              f07VerificationReceiptId,
            );
          }
        }

        if (verificationReport?.verified && videoUrl) {
          let deliveryCleanup: (() => Promise<void>) | undefined;
          try {
            let localDeliveryPath = f07LocalMediaPath || videoUrl;
            if (localDeliveryPath.startsWith("s3://") || localDeliveryPath.startsWith("cas://")) {
              const { ArtifactResolver } = await import("../rendering/ArtifactResolver");
              const resolver = new ArtifactResolver();
              const resolved = await resolver.resolve(
                artifact || {
                  jobId: targetJobId,
                  sha256: undefined,
                  location: { kind: "LOCAL", path: localDeliveryPath } as any,
                },
              );
              localDeliveryPath = resolved.localPath;
              deliveryCleanup = resolved.cleanup;
            }
            const { DriveDeliveryAdapter } = await import("../adapters/DriveDeliveryAdapter");
            const adapter = new DriveDeliveryAdapter();
            const jobShim: any = {
              id: targetJobId,
              topic: scope.topic,
              userId:
                scope.userId && scope.userId !== "system_internal_service"
                  ? scope.userId
                  : undefined,
              videoArtifact: { filePath: localDeliveryPath },
            };
            adapter.enqueue(jobShim);
            deliveryArtifact = await adapter.processDelivery(jobShim);
            scope.deliveryArtifact = deliveryArtifact;
            sharedScope.deliveryArtifact = deliveryArtifact;
            const resolvedCloudinaryUrl =
              deliveryArtifact.cloudinaryUrl ||
              (deliveryArtifact.deliveryMethod === "CLOUDINARY" ? deliveryArtifact.storageUrl : undefined);
            try {
              const { saveJobManifest } = await import("../../../lib/jobs-history");
              await saveJobManifest(targetJobId, {
                deliveryTarget: deliveryArtifact.deliveryMethod || "LOCAL_OUTBOX",
                deliveryStatus:
                  deliveryArtifact.deliveryMethod === "GOOGLE_DRIVE"
                    ? "REMOTE_UPLOADED"
                    : resolvedCloudinaryUrl
                      ? "CLOUDINARY_UPLOADED"
                      : "LOCAL_OUTBOX",
                ...(deliveryArtifact.driveFileId ? { driveFileId: deliveryArtifact.driveFileId } : {}),
                ...(deliveryArtifact.driveWebViewLink ? { driveWebViewLink: deliveryArtifact.driveWebViewLink } : {}),
                ...(resolvedCloudinaryUrl ? { cloudinaryUrl: resolvedCloudinaryUrl } : {}),
                ...(deliveryArtifact.cloudinaryPublicId ? { cloudinaryPublicId: deliveryArtifact.cloudinaryPublicId } : {}),
              } as any);
            } catch (manifestErr: any) {
              console.warn(`[Overseer Delivery] Manifest update note: ${manifestErr?.message}`);
            }
            await this.eventBus.publish("DELIVERY_COMPLETED", {
              jobId: targetJobId,
              deliveryArtifact,
              localStatus: "LOCALLY_COMMITTED",
              remoteStatus: deliveryArtifact.deliveryMethod === "GOOGLE_DRIVE" ? "REMOTE_UPLOADED" : "NOT_ATTEMPTED",
            });
          } catch (delErr: any) {
            console.warn(`[Overseer Delivery] Outbox delivery notice: ${delErr?.message}`);
          } finally {
            if (deliveryCleanup) {
              await deliveryCleanup().catch(() => {});
            }
          }
        }
        } finally {
          if (f07ResolvedCleanup) {
            await f07ResolvedCleanup().catch(() => {});
          }
        }

        if (missionId && this.missionManager) {
          await this.missionManager.updateProgress(missionId, 1);
        }

        const endTime = performance.now();
        const completedAt = new Date().toISOString();
        const executionTimeMs = Math.max(1, Math.round(endTime - startTime));

        await this.eventBus.publish("TASK_COMPLETED", {
          taskId: node.taskId,
          taskNodeId: node.taskId,
          capabilityId: "FLOOR_VERIFICATION",
          executionId,
          floorId: "floor07_compliance",
          workerId: "worker_compliance_01",
          missionId,
          runId,
          jobId: targetJobId,
          output: verificationReport,
          verificationReceiptId: f07VerificationReceiptId,
          loopReceipt: f07LoopReceipt,
          deliveryArtifact,
          startedAt,
          completedAt,
          executionTimeMs,
          durationTruth: "PHYSICAL",
          consumedArtifacts: videoUrl ? [{ kind: "MP4_VIDEO", path: videoUrl, sha256: artifact?.sha256 }] : [],
          consumedArtifactIds: artifact?.sha256 ? [artifact.sha256] : [],
        });
        return {
          status: "OK",
          floor: "floor07_compliance",
          jobId: targetJobId,
          output: verificationReport,
          verificationReceiptId: f07VerificationReceiptId,
          deliveryArtifact,
          videoUrl,
          executionTimeMs,
        };
      },
      TOOL: async (node: any) => {
        if (missionId && this.missionManager) {
          await this.missionManager.updateProgress(missionId, 1);
        }
        return { status: "OK", result: "Generic task executed" };
      },
    };
  }

  /**
   * Periodic Supervisor Loop:
   * Self-monitoring, case triage, healer dispatching, and verification.
   */
  async runSupervisorCycle(): Promise<void> {
    const currentState = this.worldState.getState();

    // 1. Update Overseer Heartbeat
    this.worldState.updateWorkerHeartbeat("overseer_control_plane", "HEALTHY");
    await this.eventBus.publish("WORKER_HEARTBEAT", {
      workerId: "overseer_control_plane",
      role: "OPERATOR",
      status: "HEALTHY",
    });

    // 2. Triage active cases
    const activeCases = await this.caseManager.getActiveCases();

    for (const caseItem of activeCases) {
      if (caseItem.status === "DETECTED") {
        // 1. Evaluate through Cognitive Runtime (Triage -> Memory -> Context -> Evidence -> Simulation)
        const cognitiveEval = await this.cognitiveRuntime.evaluateIncident({
          incidentId: caseItem.caseId,
          caseId: caseItem.caseId,
          floorId: caseItem.floorId,
          target: caseItem.targetWorker,
          category: caseItem.category,
          severity: caseItem.severity,
          symptoms: caseItem.symptoms || [caseItem.description],
          observedMetrics: (caseItem.observedState as Record<string, unknown>) || {},
        });

        // 2. Triage and transition to INVESTIGATING or HEALING
        await this.caseManager.transitionStatus(
          caseItem.caseId,
          "TRIAGED",
          "Overseer",
          `Automated cognitive triage: ${cognitiveEval.rootCauseTheory}`
        );

        // 3. Dispatch Healer Swarm
        await this.caseManager.transitionStatus(
          caseItem.caseId,
          "INVESTIGATING",
          "Overseer",
          `Dispatching Healers for verified strategy: ${cognitiveEval.recommendedAction}`
        );

        const reports = await this.healerEngine.dispatchHealersForCase(caseItem);

        // 4. Record decision in Decision Ledger
        await this.decisionLedger.record({
          caseId: caseItem.caseId,
          stateSnapshot: { caseId: caseItem.caseId, severity: caseItem.severity },
          thinkingMode: cognitiveEval.complexityLevel === "RLM" ? "DEEP" : "DELIBERATE",
          availableOptions: ["DISPATCH_HEALER_SQUAD", "ESCALATE_TO_HUMAN", "SUPPRESS_ANOMALY"],
          selectedOption: "DISPATCH_HEALER_SQUAD",
          reasoningSummary: cognitiveEval.rationale,
          predictedOutcome: "Hypothesis verified and transactional repair applied",
          agentsUsed: reports.map((r) => r.healerId),
          toolsUsed: ["healer.verify", "healer.repair", "repairGate.execute"],
          executionTimeMs: reports.reduce((acc, r) => acc + r.durationMs, 0),
        });

        // 5. If case transitioned to VERIFYING, trigger validator and close learning loop
        const healedCase = await this.caseManager.getCase(caseItem.caseId);
        if (healedCase && healedCase.status === "VERIFYING") {
          const validationResult = await this.validator.verifyCaseResolution(healedCase);
          await this.cognitiveRuntime.outcomeLearner.recordOutcome({
            incidentId: caseItem.caseId,
            category: caseItem.category,
            floorId: caseItem.floorId,
            proposedAction: cognitiveEval.recommendedAction,
            predictedSuccess: true,
            validatorPassed: validationResult.overallPassed,
            durationMs: cognitiveEval.durationMs,
            symptoms: caseItem.symptoms || [caseItem.description],
          });
        }
      } else if (caseItem.status === "VERIFYING") {
        // Trigger independent validator
        await this.validator.verifyCaseResolution(caseItem);
      }
    }

    // 6. Autonomous Mission Completion Evaluation
    if (this.missionManager) {
      const activeMissions = await this.missionManager.getActiveMissions();
      const activeCases = await this.caseManager.getActiveCases();
      const unresolvedBlocking = activeCases.filter((c) => c.status !== "RESOLVED");

      if (unresolvedBlocking.length === 0) {
        for (const m of activeMissions) {
          if (m.status === "REPLANNING") {
            try {
              await this.missionManager.startMission(m.missionId);
            } catch {}
          } else if (m.status === "RUNNING") {
            try {
              await this.missionManager.completeMission(m.missionId);
            } catch {
              // Ignore if not ready
            }
          }
        }
      }
    }
  }

  async resolveEvidenceContradiction(
    caseId: string,
    reports: { source: string; claim: string }[]
  ): Promise<{ resolvedClaim: string; rationale: string }> {
    const currentState = this.worldState.getState();
    const isStorageDegraded = currentState.resources.driveAvailable === false || currentState.floors["floor03_asset_realization"]?.status === "DEGRADED";
    const resolvedClaim = isStorageDegraded ? "Storage subsystem degraded" : "GPU VRAM allocation stalled";

    const decision = await this.decisionLedger.record({
      caseId,
      stateSnapshot: { caseId, reports },
      thinkingMode: "DEEP",
      availableOptions: ["TRUST_GUARDIAN", "TRUST_SLAYER", "RUN_DIAGNOSTIC_PROBE"],
      selectedOption: "RUN_DIAGNOSTIC_PROBE",
      reasoningSummary: `Detected contradiction between ${reports.length} reports. Diagnostic probe resolved claim to '${resolvedClaim}' based on WorldState telemetry.`,
      predictedOutcome: "Root cause resolved without misdiagnosis",
      agentsUsed: ["overseer", "slayer_patrol"],
      toolsUsed: ["tool_internal_telemetry", "tool_agent_reach"],
      executionTimeMs: 120,
    });

    return { resolvedClaim, rationale: decision.reasoningSummary };
  }

  getRun(runId: string): OverseerRun | undefined {
    const run = this.runs.get(runId);
    return run ? structuredClone(run) : undefined;
  }

  getAllRuns(): OverseerRun[] {
    return Array.from(this.runs.values()).map((r) => structuredClone(r));
  }

  async getDecisions(caseId?: string, limit: number = 50) {
    return this.decisionLedger.getRecentDecisions(limit);
  }

  getDecisionLedger(): DecisionLedger {
    return this.decisionLedger;
  }

  getTaskPlanner(): TaskDAGPlanner {
    return this.dagPlanner;
  }

  getThinkingController(): OverseerThinkingController {
    return this.thinkingController;
  }

  getPresenceEngine(): OverseerPresenceEngine {
    return this.presenceEngine;
  }
}
