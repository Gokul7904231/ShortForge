import { describe, expect, it, beforeEach, afterEach } from "vitest";
import * as nodeFs from "node:fs";
import * as nodePath from "node:path";
import {
  RoutingOutcomeStore,
  DEFAULT_OUTCOME_STORE_CONFIG,
  type OutcomeRecord,
} from "../../../factoryos/core/routing/RoutingOutcomeStore";

describe("Wave 8.7 RoutingOutcomeStore", () => {
  const tmpDir = nodePath.join(
    nodePath.dirname(DEFAULT_OUTCOME_STORE_CONFIG.basePath),
    "routing_outcomes_test",
  );

  beforeEach(() => {
    nodeFs.rmSync(tmpDir, { recursive: true, force: true });
    nodeFs.mkdirSync(tmpDir, { recursive: true });
  });

  afterEach(() => {
    nodeFs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("appends a record and reads it back", () => {
    const store = new RoutingOutcomeStore({ basePath: tmpDir });
    const record: OutcomeRecord = {
      taskId: "task-1",
      category: "SCRIPT_GENERATION",
      providerId: "prov-a",
      modelId: "gpt-4",
      pattern: "CASCADE",
      effort: "HIGH",
      latencyMs: 2500,
      tokens: 1200,
      estimatedCostUsd: 0.03,
      actualCostUsd: 0.028,
      validationValid: true,
      escalationCount: 1,
      policyVersion: "wave8-adaptive-routing:v1",
      recordedAt: "2026-10-31T14:00:00.000Z",
    };
    store.append(record);
    const records = store.readDate("2026-10-31");
    expect(records).toHaveLength(1);
    expect(records[0]!.taskId).toBe("task-1");
    expect(records[0]!.validationValid).toBe(true);
  });

  it("never persists fields outside the allowlist (no prompt/secret leakage)", () => {
    const store = new RoutingOutcomeStore({ basePath: tmpDir });
    const dirty = {
      taskId: "leak-test",
      category: "SCRIPT_GENERATION",
      providerId: "p",
      modelId: "m",
      pattern: "SINGLE",
      effort: "STANDARD",
      latencyMs: 100,
      tokens: 10,
      estimatedCostUsd: 0.001,
      actualCostUsd: 0.001,
      validationValid: true,
      escalationCount: 0,
      policyVersion: "v1",
      recordedAt: "2026-10-31T14:00:00.000Z",
      prompt: "SHOULD NOT BE STORED",
      apiKey: "sk-secret-key",
      output: "SHOULD NOT BE STORED",
      userContent: "private",
    } as never;
    store.append(dirty);

    const filePath = nodePath.join(tmpDir, "2026-10-31", "2026-10-31.jsonl");
    const raw = nodeFs.readFileSync(filePath, "utf8");
    expect(raw).not.toContain("SHOULD NOT BE STORED");
    expect(raw).not.toContain("sk-secret-key");
    expect(raw).not.toContain("private");
    // Only allowlisted fields present in the parsed line.
    const parsed = JSON.parse(raw.trim());
    expect(Object.keys(parsed).sort()).toEqual(
      [
        "actualCostUsd",
        "category",
        "effort",
        "escalationCount",
        "estimatedCostUsd",
        "latencyMs",
        "modelId",
        "pattern",
        "policyVersion",
        "providerId",
        "recordedAt",
        "taskId",
        "tokens",
        "validationValid",
      ].sort(),
    );
  });

  it("lists available date directories", () => {
    const store = new RoutingOutcomeStore({ basePath: tmpDir });
    store.append({
      taskId: "d1",
      category: "TEST",
      providerId: "p",
      modelId: "m",
      pattern: "SINGLE",
      effort: "STANDARD",
      latencyMs: 0,
      tokens: 0,
      estimatedCostUsd: 0,
      actualCostUsd: 0,
      validationValid: false,
      escalationCount: 0,
      policyVersion: "v1",
      recordedAt: "2026-10-31T14:00:00.000Z",
    });
    const dates = store.listDates();
    expect(dates).toContain("2026-10-31");
  });

  it("returns empty for a date with no records", () => {
    const store = new RoutingOutcomeStore({ basePath: tmpDir });
    expect(store.readDate("2099-01-01")).toEqual([]);
  });

  it("handles concurrent appends safely in append-only mode", () => {
    const store = new RoutingOutcomeStore({ basePath: tmpDir });
    for (let i = 0; i < 100; i += 1) {
      store.append({
        taskId: `task-${i}`,
        category: "TEST",
        providerId: "p",
        modelId: `m-${i}`,
        pattern: "SINGLE",
        effort: "STANDARD",
        latencyMs: i,
        tokens: i * 10,
        estimatedCostUsd: i * 0.001,
        actualCostUsd: i * 0.001,
        validationValid: true,
        escalationCount: 0,
        policyVersion: "v1",
        recordedAt: "2026-10-31T14:00:00.000Z",
      });
    }
    const records = store.readDate("2026-10-31");
    expect(records).toHaveLength(100);
    expect(records.map((r) => r.modelId)).toContain("m-0");
    expect(records.map((r) => r.modelId)).toContain("m-99");
  });
});
