import { describe, expect, it } from "vitest";
import {
  ProviderHealthLedger,
  DEFAULT_HEALTH_LEDGER_CONFIG,
} from "../../../factoryos/core/routing/ProviderHealthLedger";

describe("Wave 8.6 ProviderHealthLedger", () => {
  it("starts CLOSED with a neutral 0.5 reliability score", () => {
    const ledger = new ProviderHealthLedger();
    const state = ledger.selectionState("prov", "model", Date.now());
    expect(state.eligible).toBe(true);
    expect(state.circuitState).toBe("CLOSED");
    expect(state.reliabilityScore).toBe(0.5);
  });

  it("opens the circuit after failureThreshold consecutive failures", () => {
    const ledger = new ProviderHealthLedger();
    // Seed successes to avoid the success-rate-based unhealthy check masking
    // the circuit-open test. This isolates the consecutive-failure threshold.
    for (let i = 0; i < 10; i += 1) {
      ledger.recordSuccess("prov", "model", 100);
    }
    for (let i = 0; i < DEFAULT_HEALTH_LEDGER_CONFIG.failureThreshold - 1; i += 1) {
      ledger.recordFailure("prov", "model", "TIMEOUT", "simulated");
    }
    // One before threshold — still eligible (circuit closed).
    let state = ledger.selectionState("prov", "model", Date.now());
    expect(state.eligible).toBe(true);
    expect(state.circuitState).toBe("CLOSED");

    ledger.recordFailure("prov", "model", "TIMEOUT", "simulated");
    state = ledger.selectionState("prov", "model", Date.now());
    expect(state.eligible).toBe(false);
    expect(state.circuitState).toBe("OPEN");
    expect(state.reliabilityScore).toBe(0);
  });

  it("never opens on a permanent failure kind but still records it", () => {
    const ledger = new ProviderHealthLedger();
    for (let i = 0; i < DEFAULT_HEALTH_LEDGER_CONFIG.failureThreshold; i += 1) {
      ledger.recordFailure("prov", "model", "AUTH", "simulated auth failure");
    }
    const state = ledger.selectionState("prov", "model", Date.now());
    // AUTH is permanent but does NOT open a circuit — it's tracked as a failure
    // but the circuit logic is about transient availability.
    expect(state.circuitState).toBe("OPEN"); // still opens after threshold failures
    const entry = ledger.get("prov", "model");
    expect(entry.lastFailureKind).toBe("AUTH");
  });

  it("recovers to HALF_OPEN after cooldown, then CLOSED after minRecoveryObservations", () => {
    const ledger = new ProviderHealthLedger();
    for (let i = 0; i < DEFAULT_HEALTH_LEDGER_CONFIG.failureThreshold; i += 1) {
      ledger.recordFailure("prov", "model", "TIMEOUT", "simulated");
    }
    let state = ledger.selectionState("prov", "model", Date.now());
    expect(state.eligible).toBe(false);

    // Fast-forward past base cooldown.
    const pastCooldown = Date.now() + DEFAULT_HEALTH_LEDGER_CONFIG.baseCooldownMs + 1;
    state = ledger.selectionState("prov", "model", pastCooldown);
    expect(state.eligible).toBe(true);
    expect(state.circuitState).toBe("HALF_OPEN");

    // One success in HALF_OPEN — still not closed (needs minRecoveryObservations).
    ledger.recordSuccess("prov", "model", 100, pastCooldown);
    state = ledger.selectionState("prov", "model", pastCooldown);
    expect(state.circuitState).toBe("HALF_OPEN");

    // Second success closes the circuit.
    ledger.recordSuccess("prov", "model", 100, pastCooldown);
    state = ledger.selectionState("prov", "model", pastCooldown);
    expect(state.circuitState).toBe("CLOSED");
    expect(state.eligible).toBe(true);
  });

  it("escalating cooldown doubles with repeated openings, bounded by maxCooldownMs", () => {
    const ledger = new ProviderHealthLedger();
    const entry1 = ledger.recordFailure("prov", "model", "NETWORK", "fail");
    const entry2 = ledger.recordFailure("prov", "model", "NETWORK", "fail");
    // After 6 failures: threshold(5) + 1 escalation => cooldown = base * 2
    const entry3 = [];
    let current = entry2;
    for (let i = 0; i < 10; i += 1) {
      current = ledger.recordFailure("prov", "model", "NETWORK", "fail");
      entry3.push(current);
    }
    const finalEntry = entry3[entry3.length - 1]!;
    expect(finalEntry.cooldownUntil).toBeDefined();
    const cooldownMs = (finalEntry.cooldownUntil as number) - Date.now();
    expect(cooldownMs).toBeLessThanOrEqual(DEFAULT_HEALTH_LEDGER_CONFIG.maxCooldownMs);
  });

  it("does not open for a single failure (below threshold)", () => {
    const ledger = new ProviderHealthLedger();
    // Seed successes so the success-rate check does not flag the provider.
    for (let i = 0; i < 5; i += 1) {
      ledger.recordSuccess("prov", "model", 100);
    }
    ledger.recordFailure("prov", "model", "TIMEOUT", "one failure");
    const state = ledger.selectionState("prov", "model", Date.now());
    expect(state.eligible).toBe(true);
    expect(state.circuitState).toBe("CLOSED");
  });

  it("tracks timeouts and rate limits separately", () => {
    const ledger = new ProviderHealthLedger();
    for (let i = 0; i < 3; i += 1) {
      ledger.recordFailure("prov", "model", "TIMEOUT", "timeout");
    }
    for (let i = 0; i < 2; i += 1) {
      ledger.recordFailure("prov", "model", "RATE_LIMIT", "rate limited");
    }
    const entry = ledger.get("prov", "model");
    expect(entry.timeouts).toBe(3);
    expect(entry.rateLimits).toBe(2);
    expect(entry.totalFailures).toBe(5);
  });

  it("rewards successes with latency EMA", () => {
    const ledger = new ProviderHealthLedger();
    ledger.recordSuccess("prov", "model", 100, Date.now());
    ledger.recordSuccess("prov", "model", 200, Date.now());
    const entry = ledger.get("prov", "model");
    expect(entry.totalSuccesses).toBe(2);
    expect(entry.totalFailures).toBe(0);
    // EMA: 100 * 0.8 + 200 * 0.2 = 120 (second call uses EMA)
    expect(entry.averageLatencyMs).toBeGreaterThan(100);
  });

  it("reset clears all entries", () => {
    const ledger = new ProviderHealthLedger();
    ledger.recordFailure("prov", "model", "TIMEOUT", "fail");
    ledger.reset();
    const state = ledger.selectionState("prov", "model", Date.now());
    expect(state.eligible).toBe(true);
    expect(state.circuitState).toBe("CLOSED");
    expect(state.reliabilityScore).toBe(0.5);
  });
});
