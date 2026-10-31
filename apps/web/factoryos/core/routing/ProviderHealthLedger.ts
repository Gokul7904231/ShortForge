/**
 * ShortForge / FactoryOS — Wave 8 Provider Health Ledger
 *
 * Tracks four DISTINCT signals per provider+model. Conflating them is how a
 * healthy provider ends up serving a workload it cannot actually do:
 *
 *   1. providerHealth   — is the provider endpoint serving traffic at all
 *   2. modelAvailability — is this particular model answerable right now
 *   3. capability       — CAN the model do this kind of task (static metadata)
 *   4. taskQuality      — has the model been evidenced to do THIS task well
 *
 * Only (1) and (2) are dynamic here. (3) and (4) live in ModelRoutingContracts
 * and ModelQualification respectively.
 *
 * Anti-oscillation rules:
 *   - a circuit only closes again after a minimum number of recovery
 *     observations, so a single lucky call does not flip the provider back in
 *   - repeated failures impose an escalating cooldown
 *   - an explicitly recorded failover reason accompanies every state change
 */

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";
export type FailureKind =
  | "TIMEOUT"
  | "RATE_LIMIT"
  | "AUTH"
  | "BAD_REQUEST"
  | "SERVER_ERROR"
  | "NETWORK"
  | "VALIDATION"
  | "UNKNOWN";

/** Permanent failures must never be retried. */
export const PERMANENT_FAILURE_KINDS: readonly FailureKind[] = [
  "AUTH",
  "BAD_REQUEST",
  "VALIDATION",
];

export interface ProviderHealthEntry {
  readonly providerId: string;
  readonly modelId: string;
  readonly circuitState: CircuitState;
  readonly consecutiveFailures: number;
  readonly totalSuccesses: number;
  readonly totalFailures: number;
  readonly successRate: number;
  readonly timeouts: number;
  readonly rateLimits: number;
  readonly averageLatencyMs: number;
  readonly lastSuccessAt?: number;
  readonly lastFailureAt?: number;
  readonly lastFailureKind?: FailureKind;
  /** Epoch ms before which this entry must not be selected. */
  readonly cooldownUntil?: number;
  /** Successful observations since the circuit last opened. */
  readonly recoveryObservations: number;
  readonly lastFailoverReason?: string;
}

export interface HealthLedgerConfig {
  /** Failures required to open the circuit. */
  readonly failureThreshold: number;
  /** Base cooldown applied on open, in milliseconds. */
  readonly baseCooldownMs: number;
  /** Maximum cooldown after repeated failures, in milliseconds. */
  readonly maxCooldownMs: number;
  /** Successful observations required before an OPEN circuit may close. */
  readonly minRecoveryObservations: number;
  /** Error rate above which a CLOSED circuit is treated as unhealthy. */
  readonly unhealthyErrorRate: number;
}

export const DEFAULT_HEALTH_LEDGER_CONFIG: HealthLedgerConfig = {
  failureThreshold: 5,
  baseCooldownMs: 30_000,
  maxCooldownMs: 300_000,
  minRecoveryObservations: 2,
  unhealthyErrorRate: 0.85,
};

export interface HealthSnapshot {
  readonly entries: readonly ProviderHealthEntry[];
  readonly observedAt: number;
}

function emptyEntry(providerId: string, modelId: string): ProviderHealthEntry {
  return {
    providerId,
    modelId,
    circuitState: "CLOSED",
    consecutiveFailures: 0,
    totalSuccesses: 0,
    totalFailures: 0,
    successRate: 1,
    timeouts: 0,
    rateLimits: 0,
    averageLatencyMs: 0,
    recoveryObservations: 0,
  };
}

export class ProviderHealthLedger {
  private readonly entries = new Map<string, ProviderHealthEntry>();
  private readonly config: HealthLedgerConfig;

  constructor(config: Partial<HealthLedgerConfig> = {}) {
    this.config = { ...DEFAULT_HEALTH_LEDGER_CONFIG, ...config };
  }

  private static key(providerId: string, modelId: string): string {
    return `${providerId}:${modelId}`;
  }

  private entry(providerId: string, modelId: string): ProviderHealthEntry {
    const key = ProviderHealthLedger.key(providerId, modelId);
    let found = this.entries.get(key);
    if (!found) {
      found = emptyEntry(providerId, modelId);
      this.entries.set(key, found);
    }
    return found;
  }

  get(providerId: string, modelId: string): ProviderHealthEntry {
    return { ...this.entry(providerId, modelId) };
  }

  snapshot(): HealthSnapshot {
    return {
      entries: [...this.entries.values()].map((entry) => ({ ...entry })),
      observedAt: Date.now(),
    };
  }

  /**
   * Records a successful call. A HALF_OPEN circuit needs
   * `minRecoveryObservations` successes before it closes, so one success does
   * not restore a provider that has been failing.
   */
  recordSuccess(
    providerId: string,
    modelId: string,
    latencyMs: number,
    now = Date.now(),
  ): ProviderHealthEntry {
    const current = this.entry(providerId, modelId);
    const totalAttempts = current.totalSuccesses + current.totalFailures + 1;

    let circuitState = current.circuitState;
    let recoveryObservations = current.recoveryObservations;
    let cooldownUntil = current.cooldownUntil;

    if (current.circuitState === "HALF_OPEN") {
      recoveryObservations += 1;
      if (recoveryObservations >= this.config.minRecoveryObservations) {
        circuitState = "CLOSED";
        recoveryObservations = 0;
        cooldownUntil = undefined;
      }
    } else if (current.circuitState === "OPEN") {
      // A success while OPEN is only possible after the cooldown elapsed; the
      // caller must have routed a probe explicitly.
      circuitState = "HALF_OPEN";
      recoveryObservations = 1;
    }

    const updated: ProviderHealthEntry = {
      ...current,
      circuitState,
      consecutiveFailures: 0,
      totalSuccesses: current.totalSuccesses + 1,
      successRate: (current.totalSuccesses + 1) / totalAttempts,
      averageLatencyMs:
        current.averageLatencyMs === 0
          ? Math.max(0, latencyMs)
          : current.averageLatencyMs * 0.8 + Math.max(0, latencyMs) * 0.2,
      lastSuccessAt: now,
      recoveryObservations,
      cooldownUntil,
    };
    this.entries.set(ProviderHealthLedger.key(providerId, modelId), updated);
    return { ...updated };
  }

  /**
   * Records a failed call and applies the circuit-breaker transition.
   */
  recordFailure(
    providerId: string,
    modelId: string,
    kind: FailureKind,
    reason: string,
    now = Date.now(),
  ): ProviderHealthEntry {
    const current = this.entry(providerId, modelId);
    const totalAttempts = current.totalSuccesses + current.totalFailures + 1;
    const consecutiveFailures = current.consecutiveFailures + 1;

    let circuitState = current.circuitState;
    let cooldownUntil = current.cooldownUntil;
    let recoveryObservations = current.recoveryObservations;

    if (consecutiveFailures >= this.config.failureThreshold) {
      circuitState = "OPEN";
      recoveryObservations = 0;
      // Cooldown doubles with each open, bounded by maxCooldownMs.
      const escalation = Math.pow(
        2,
        Math.max(0, consecutiveFailures - this.config.failureThreshold),
      );
      cooldownUntil =
        now + Math.min(this.config.baseCooldownMs * escalation, this.config.maxCooldownMs);
    } else if (current.circuitState === "HALF_OPEN") {
      // A failed probe re-opens the circuit immediately.
      circuitState = "OPEN";
      recoveryObservations = 0;
      cooldownUntil = now + this.config.baseCooldownMs;
    }

    const updated: ProviderHealthEntry = {
      ...current,
      circuitState,
      consecutiveFailures,
      totalFailures: current.totalFailures + 1,
      successRate: current.totalSuccesses / totalAttempts,
      timeouts: current.timeouts + (kind === "TIMEOUT" ? 1 : 0),
      rateLimits: current.rateLimits + (kind === "RATE_LIMIT" ? 1 : 0),
      lastFailureAt: now,
      lastFailureKind: kind,
      cooldownUntil,
      recoveryObservations,
      lastFailoverReason: reason,
    };
    this.entries.set(ProviderHealthLedger.key(providerId, modelId), updated);
    return { ...updated };
  }

  /**
   * Returns the current selection state for a candidate. A circuit that is
   * OPEN but past its cooldown becomes HALF_OPEN (probe eligible).
   */
  selectionState(
    providerId: string,
    modelId: string,
    now = Date.now(),
  ): {
    readonly eligible: boolean;
    readonly reason?: string;
    readonly circuitState: CircuitState;
    readonly reliabilityScore: number;
  } {
    const entry = this.entry(providerId, modelId);

    if (entry.circuitState === "OPEN") {
      const cooldownUntil = entry.cooldownUntil ?? 0;
      if (now >= cooldownUntil) {
        return {
          eligible: true,
          reason: "circuit_open_cooldown_elapsed_probe_allowed",
          circuitState: "HALF_OPEN",
          reliabilityScore: this.reliabilityScore(entry),
        };
      }
      return {
        eligible: false,
        reason: `circuit_open_until_${cooldownUntil}`,
        circuitState: "OPEN",
        reliabilityScore: this.reliabilityScore(entry),
      };
    }

    if (
      entry.circuitState === "CLOSED" &&
      entry.successRate < 1 - this.config.unhealthyErrorRate
    ) {
      return {
        eligible: false,
        reason: `error_rate_${entry.successRate.toFixed(3)}_exceeds_threshold`,
        circuitState: entry.circuitState,
        reliabilityScore: this.reliabilityScore(entry),
      };
    }

    return {
      eligible: true,
      circuitState: entry.circuitState,
      reliabilityScore: this.reliabilityScore(entry),
    };
  }

  /**
   * Reliability in [0,1]. A model with no observations is treated as unknown
   * rather than perfect, so an unproven candidate cannot outrank a proven one
   * on reliability alone.
   */
  private reliabilityScore(entry: ProviderHealthEntry): number {
    const attempts = entry.totalSuccesses + entry.totalFailures;
    if (attempts === 0) return 0.5;
    if (entry.circuitState === "OPEN") return 0;
    if (entry.circuitState === "HALF_OPEN") return Math.min(entry.successRate, 0.5);
    return entry.successRate;
  }

  reset(): void {
    this.entries.clear();
  }
}
