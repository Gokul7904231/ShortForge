/**
 * FactoryOS Distributed Compute Gateway
 *
 * Front door for compute dispatch across FactoryOS and ShortForge.
 * Initializes only render-capable workers into the unified ComputePool.
 * and manages job lifecycle, CAS registration, and receipt verification.
 */

import {
  ComputeJob,
  ComputePolicy,
  ExecutionReceipt,
  DEFAULT_COMPUTE_POLICY,
  ProviderType,
} from "../contracts/ComputeContracts";
import { ComputeRouter, RoutingDecision, type GlideRoutingMode } from "../router/ComputeRouter";
import { GlideWorkerSelectionAdvisor } from "../router/GlideWorkerSelectionAdvisor";
import { GlideDecisionAdapter } from "../../intelligence/decision/GlideDecisionAdapter";
import { LocalComputeProvider } from "../providers/LocalComputeProvider";
import { KaggleComputeProvider } from "../providers/KaggleComputeProvider";
import { LightningComputeProvider } from "../providers/LightningComputeProvider";
import { PersistentWorkerComputeProvider } from "../providers/PersistentWorkerComputeProvider";
import { KaggleNotebookComputeProvider } from "../providers/KaggleNotebookComputeProvider";
import { HostedSandboxComputeProvider } from "../providers/HostedSandboxComputeProvider";
import {
  DaytonaSandboxAdapter,
  InstaVMSandboxAdapter,
} from "../sandboxes";
import { InstaBoxFleetRegistry } from "../instabox";
import { ComputePool, type ComputeSurface } from "../pool";
import { ContentAddressedStore } from "../cas/ContentAddressedStore";
import type { TreasuryEconomicPermit } from "../../treasury/TreasuryContracts";
import type { TreasuryService } from "../../treasury/TreasuryService";
import { computeTreasuryExecutionScopeDigest } from "../../treasury/TreasuryScope";

export class ComputeGateway {
  private static instance: ComputeGateway | null = null;
  private router: ComputeRouter;
  private cas: ContentAddressedStore;
  private pool: ComputePool;
  private treasuryService?: TreasuryService;
  private treasuryRequired = false;

  private constructor(policy: ComputePolicy = DEFAULT_COMPUTE_POLICY) {
    const glideMode = this.parseGlideMode(
      process.env.FASTINO_GLIDE_ROUTING_MODE ?? "OFF",
    );

    const glideWorkerSelectionAdvisor =
      glideMode !== "OFF" && process.env.FASTINO_GLIDE_ENABLED === "true"
        ? new GlideWorkerSelectionAdvisor({
            adapter: new GlideDecisionAdapter({
              timeoutMs: this.parseDecisionTimeoutMs(
                process.env.FASTINO_GLIDE_WORKER_TIMEOUT_MS,
                750,
              ),
            }),
          })
        : undefined;

    const telemetryMinSamples = this.parsePositiveInt(
      process.env.COMPUTE_TELEMETRY_MIN_SAMPLES,
      3,
    );

    this.router = new ComputeRouter(policy, {
      glideWorkerSelectionAdvisor,
      glideRoutingMode: glideMode,
      telemetryMinSamples,
    });
    this.cas = ContentAddressedStore.getInstance();
    this.pool = new ComputePool();
    this.router.bindWorkerPool(this.pool);

    this.registerPoolProvider(new LocalComputeProvider(), "LOCAL");
    this.registerPoolProvider(new KaggleNotebookComputeProvider(), "NOTEBOOK");

    // Hosted sandboxes are real workers only when their render command/output
    // contract is configured. Unconfigured ones fail closed and never become
    // routing candidates.
    this.registerPoolProvider(
      new HostedSandboxComputeProvider({
        adapter: new DaytonaSandboxAdapter(),
      }),
      "SANDBOX",
    );
    this.registerPoolProvider(
      new HostedSandboxComputeProvider({
        adapter: new InstaVMSandboxAdapter(),
      }),
      "SANDBOX",
    );

    // Register genuine InstaBox fleet node providers into both ComputePool and ComputeRouter.
    // They are surface: "INSTABOX", and fail closed (BLOCKED) until real worker nodes register and heartbeat.
    for (const nodeProvider of InstaBoxFleetRegistry.getInstance().getAllNodeProviders()) {
      this.registerPoolProvider(nodeProvider, "INSTABOX");
    }

    // Legacy/control-plane providers remain discoverable for existing control
    // surfaces, but because they are not bound into the ComputePool they cannot
    // become render candidates.
    this.router.registerProvider(new PersistentWorkerComputeProvider());
    this.router.registerProvider(new LightningComputeProvider());
    this.router.registerProvider(new KaggleComputeProvider());
  }

  public static getInstance(policy?: ComputePolicy): ComputeGateway {
    const globalKey = Symbol.for("factoryos.compute.gateway");
    const globalObj = globalThis as unknown as { [key: symbol]: ComputeGateway };
    if (!globalObj[globalKey]) {
      globalObj[globalKey] = new ComputeGateway(policy);
    }
    return globalObj[globalKey];
  }

  public static resetInstanceForTesting(policy?: ComputePolicy): ComputeGateway {
    const globalKey = Symbol.for("factoryos.compute.gateway");
    const globalObj = globalThis as unknown as { [key: symbol]: ComputeGateway };
    globalObj[globalKey] = new ComputeGateway(policy);
    return globalObj[globalKey];
  }

  private parseGlideMode(value: string): GlideRoutingMode {
    const normalized = value.trim().toUpperCase();
    return normalized === "SHADOW" || normalized === "CANARY" ? normalized : "OFF";
  }

  private parsePositiveInt(value: string | undefined, fallback: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(1, Math.min(100, Math.round(parsed)));
  }

  private parseDecisionTimeoutMs(value: string | undefined, fallback: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(250, Math.min(3000, Math.round(parsed)));
  }

  private registerPoolProvider(
    provider: import("../providers/ComputeProvider").IComputeProvider,
    surface: ComputeSurface,
  ): void {
    this.pool.registerProvider(provider, surface);
    this.router.registerProvider(provider);
  }

  public bindTreasury(service: TreasuryService, required = process.env.NODE_ENV === "production"): void {
    if (this.treasuryService && this.treasuryService !== service && process.env.NODE_ENV === "production") {
      throw new Error("[ComputeGateway] Treasury service is already bound; refusing to replace the economic authority");
    }
    this.treasuryService = service;
    this.treasuryRequired = this.treasuryRequired || required;
  }

  public getRouter(): ComputeRouter {
    return this.router;
  }

  public getPool(): ComputePool {
    return this.pool;
  }

  public getCAS(): ContentAddressedStore {
    return this.cas;
  }

  /**
   * Plans compute routing for a job without executing it.
   */
  public async planJob(job: ComputeJob, preferredProviderType?: ProviderType): Promise<RoutingDecision> {
    return this.router.planProvider(job, preferredProviderType);
  }

  /**
   * Submits a compute job for execution with utility routing, CAS tracking, and failover.
   */
  public async submitJob(
    job: ComputeJob,
    onProgress?: (msg: string) => void,
    preferredProviderType?: ProviderType,
    economicPermit?: TreasuryEconomicPermit,
  ): Promise<{ receipt: ExecutionReceipt; failovers: string[] }> {
    const requiresTreasury = this.treasuryRequired || process.env.NODE_ENV === "production";

    if (job.workloadType === "RENDER" && requiresTreasury) {
      if (!this.treasuryService || !economicPermit) {
        throw new Error(
          "[ComputeGateway] Production render requires an active TreasuryEconomicPermit",
        );
      }
      const renderIntent = (job.manifest as { renderIntent?: unknown }).renderIntent;
      const expectedScopeDigest = computeTreasuryExecutionScopeDigest({
        version: 1,
        missionId: job.missionId || economicPermit.missionId,
        jobId: job.jobId,
        floorId: economicPermit.floorId || "floor06_rendering",
        overseerCommandId: economicPermit.overseerCommandId,
        renderIntent,
      });

      if (expectedScopeDigest !== economicPermit.scopeDigest) {
        throw new Error(
          "[ComputeGateway] Treasury permit does not match the actual render execution scope",
        );
      }

      await this.treasuryService.validatePermit(economicPermit, {
        jobId: job.jobId,
        missionId: job.missionId || economicPermit.missionId,
        scopeDigest: expectedScopeDigest,
        accountId: economicPermit.accountId,
      });
    }

    const guardedJob = economicPermit
      ? {
          ...job,
          manifest: {
            ...job.manifest,
            treasuryPermitId: economicPermit.permitId,
            treasuryReservationId: economicPermit.reservationId,
            treasuryScopeDigest: economicPermit.scopeDigest,
          },
        }
      : job;

    return this.router.dispatchWithFailover(
      guardedJob,
      onProgress,
      preferredProviderType,
      economicPermit ? economicPermit.maxRetries : undefined,
    );
  }
}
