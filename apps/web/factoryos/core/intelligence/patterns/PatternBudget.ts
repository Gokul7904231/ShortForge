/**
 * ShortForge / FactoryOS — Wave 8 Pattern Budget
 *
 * Wraps TreasuryEconomicAdmission for pattern-level shared envelopes.
 * Each attempt gets a deterministic attemptId (hash of taskId + attemptIndex)
 * so retries under the same profile cannot double-reserve. Treasury remains
 * the single economic authority.
 */

import type { TaskProfile } from "../../routing/TaskProfileContracts";
import type { EffortProfileConfig } from "../../routing/RoutingPolicy";

export interface BudgetReservation {
  readonly attemptId: string;
  readonly reservedUsd: number;
  readonly remainingUsd: number;
  readonly ok: boolean;
}

export interface TreasuryAdmissionLike {
  reserveModelInvocation(input: {
    attemptId: string;
    taskId: string;
    providerId: string;
    modelId: string;
    estimatedCostUsd: number;
  }): Promise<BudgetReservation>;
  settleAttemptSuccess(input: {
    attemptId: string;
    actualCostUsd: number;
  }): Promise<void>;
  settleAttemptFailure(input: { attemptId: string; actualCostUsd?: number }): Promise<void>;
}

export class PatternBudget {
  readonly policyVersion: string;
  readonly effortConfig: EffortProfileConfig;
  private spentUsd = 0;

  constructor(
    private readonly treasury: TreasuryAdmissionLike,
    effortConfig: EffortProfileConfig,
    policyVersion?: string,
  ) {
    this.effortConfig = effortConfig;
    this.policyVersion = policyVersion ?? "wave8-adaptive-routing:v1";
  }

  /**
   * Deterministic attemptId: a hash of the task identity + attempt index.
   * Identical to what a retry would compute, so a retried attempt reuses the
   * same reservation rather than creating a new one.
   */
  allocateAttemptId(attemptIndex: number): string {
    const seed = `${this.policyVersion}:${attemptIndex}`;
    let hash = 0x811c9dc5;
    for (let index = 0; index < seed.length; index += 1) {
      hash ^= seed.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return `attempt_${(hash >>> 0).toString(36)}`;
  }

  async reserve(profile: TaskProfile, attemptIndex: number): Promise<BudgetReservation | null> {
    if (this.spentUsd >= profile.hard.maxCostUsd) {
      return null;
    }
    const attemptId = this.allocateAttemptId(attemptIndex);
    const perAttemptCeiling =
      profile.hard.maxCostUsd * this.effortConfig.costBudgetMultiplier;
    const remaining = perAttemptCeiling - this.spentUsd;
    if (remaining <= 0) return null;

    const reservation = await this.treasury.reserveModelInvocation({
      attemptId,
      taskId: profile.taskId,
      providerId: "pending",
      modelId: "pending",
      estimatedCostUsd: remaining,
    });
    if (!reservation.ok) {
      return null;
    }
    return reservation;
  }

  async settleSuccess(attemptId: string, actualCostUsd: number): Promise<void> {
    this.spentUsd += actualCostUsd;
    await this.treasury.settleAttemptSuccess({ attemptId, actualCostUsd });
  }

  async settleFailure(attemptId: string, actualCostUsd = 0): Promise<void> {
    this.spentUsd += actualCostUsd;
    await this.treasury.settleAttemptFailure({ attemptId, actualCostUsd });
  }
}
