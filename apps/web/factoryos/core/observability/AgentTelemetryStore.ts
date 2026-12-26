/**
 * AgentTelemetryStore — Non-blocking telemetry persistence with a 500-item
 * in-memory ring buffer fallback.
 *
 * Every payload is redacted via AgentObservabilityRedaction before storage.
 * Telemetry failures never block or crash a live render.
 */

import type {
  AgentEvalReceipt,
  AgentRunRecord,
} from "./AgentObservabilityContracts";
import {
  redactTelemetryValue,
  summarizeTelemetryValue,
} from "./AgentObservabilityRedaction";
import { exportEvalToLangfuse, exportRunToLangfuse } from "./LangfuseExporter";

const RING_CAPACITY = 500;

// Canonical tracked agents: keep aligned with emitted agentIds to avoid
// NO_DATA alias rows duplicating active floors on the observability scorecard.
export const KNOWN_AGENT_IDS = [
  "floor01-strategy",
  "floor02-scripting",
  "floor03-image-resolver",
  "floor04-tts",
  "floor05-timeline",
  "floor06-rendering",
  "F06-render-dispatch",
  "F07-verifier",
] as const;

export class AgentTelemetryStore {
  private static instance: AgentTelemetryStore | null = null;
  private runs: AgentRunRecord[] = [];
  private evals: AgentEvalReceipt[] = [];
  private exportedRunIds = new Set<string>();

  static getInstance(): AgentTelemetryStore {
    if (!this.instance) {
      this.instance = new AgentTelemetryStore();
    }
    return this.instance;
  }

  private pushBounded<T>(arr: T[], item: T): void {
    arr.push(item);
    if (arr.length > RING_CAPACITY) {
      arr.splice(0, arr.length - RING_CAPACITY);
    }
  }

  recordRun(raw: AgentRunRecord): AgentRunRecord {
    const safe: AgentRunRecord = {
      ...raw,
      input:
        raw.input !== undefined
          ? summarizeTelemetryValue(redactTelemetryValue(raw.input))
          : undefined,
      output:
        raw.output !== undefined
          ? summarizeTelemetryValue(redactTelemetryValue(raw.output))
          : undefined,
      evidence:
        raw.evidence !== undefined
          ? (summarizeTelemetryValue(
              redactTelemetryValue(raw.evidence),
            ) as Record<string, unknown>)
          : undefined,
      error: raw.error
        ? (redactTelemetryValue(raw.error) as AgentRunRecord["error"])
        : raw.error,
    };
    const idx = this.runs.findIndex((r) => r.runId === safe.runId);
    if (idx >= 0) {
      this.runs[idx] = safe;
    } else {
      this.pushBounded(this.runs, safe);
    }
    if (safe.status !== "RUNNING" && !this.exportedRunIds.has(safe.runId)) {
      this.exportedRunIds.add(safe.runId);
      exportRunToLangfuse(safe);
    }
    return safe;
  }

  recordEval(raw: AgentEvalReceipt): AgentEvalReceipt {
    const safe: AgentEvalReceipt = {
      ...raw,
      checks: raw.checks.map((c) => ({
        ...c,
        detail: String(redactTelemetryValue(c.detail)),
        evidence:
          c.evidence !== undefined
            ? summarizeTelemetryValue(redactTelemetryValue(c.evidence))
            : undefined,
      })),
      failures: raw.failures.map((f) => String(redactTelemetryValue(f))),
    };
    const idx = this.evals.findIndex((e) => e.receiptId === safe.receiptId);
    if (idx >= 0) {
      this.evals[idx] = safe;
    } else {
      this.pushBounded(this.evals, safe);
    }
    exportEvalToLangfuse(safe, this.getRunById(safe.runId));
    return safe;
  }

  getDataSource(): "mongodb" | "memory" {
    return "memory";
  }

  listRuns(sinceMs?: number): AgentRunRecord[] {
    const filtered = sinceMs
      ? this.runs.filter((r) => Date.parse(r.startedAt) >= sinceMs)
      : this.runs;
    return [...filtered].sort(
      (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
    );
  }

  listEvals(sinceMs?: number): AgentEvalReceipt[] {
    const filtered = sinceMs
      ? this.evals.filter((e) => Date.parse(e.evaluatedAt) >= sinceMs)
      : this.evals;
    return [...filtered].sort(
      (a, b) => Date.parse(b.evaluatedAt) - Date.parse(a.evaluatedAt),
    );
  }

  getRunsForAgent(agentId: string, limit = 25): AgentRunRecord[] {
    return this.listRuns()
      .filter((r) => r.agentId === agentId)
      .slice(0, limit);
  }

  getEvalsForAgent(agentId: string, limit = 25): AgentEvalReceipt[] {
    return this.listEvals()
      .filter((e) => e.agentId === agentId)
      .slice(0, limit);
  }

  getRunsForMission(missionId: string): AgentRunRecord[] {
    return this.listRuns().filter(
      (r) => r.missionId === missionId || r.jobId === missionId,
    );
  }

  getEvalsForMission(missionId: string): AgentEvalReceipt[] {
    return this.listEvals().filter(
      (e) => e.missionId === missionId || e.jobId === missionId,
    );
  }

  getRunById(runId: string): AgentRunRecord | undefined {
    return this.runs.find((r) => r.runId === runId);
  }

  clearForTest(): void {
    this.runs = [];
    this.evals = [];
    this.exportedRunIds.clear();
  }
}
