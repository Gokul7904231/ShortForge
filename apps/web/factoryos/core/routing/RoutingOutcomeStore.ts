/**
 * ShortForge / FactoryOS — Wave 8 Routing Outcome Store
 *
 * Append-only JSONL store for routing + pattern outcomes. Records are
 * minimal and never contain prompts, outputs, API keys or user content.
 *
 * Storage path: data/factoryos_state/routing_outcomes/<date>.jsonl
 */

import * as nodeFs from "node:fs";
import * as nodePath from "node:path";

export interface OutcomeRecord {
  readonly taskId: string;
  readonly category: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly pattern: string;
  readonly effort: string;
  readonly latencyMs: number;
  readonly tokens: number;
  readonly estimatedCostUsd: number;
  readonly actualCostUsd: number;
  readonly validationValid: boolean;
  readonly escalationCount: number;
  readonly policyVersion: string;
  readonly recordedAt: string;
}

export interface OutcomeStoreConfig {
  readonly basePath: string;
  readonly maxFileSizeBytes?: number;
}

export const DEFAULT_OUTCOME_STORE_CONFIG: OutcomeStoreConfig = {
  basePath: "data/factoryos_state/routing_outcomes",
  maxFileSizeBytes: 10 * 1024 * 1024,
};

/**
 * The only fields the store will persist. Anything else is dropped, which is
 * the guard against prompt/secret leakage in outcome records.
 */
const ALLOWED_FIELDS: ReadonlyArray<keyof OutcomeRecord> = [
  "taskId",
  "category",
  "providerId",
  "modelId",
  "pattern",
  "effort",
  "latencyMs",
  "tokens",
  "estimatedCostUsd",
  "actualCostUsd",
  "validationValid",
  "escalationCount",
  "policyVersion",
  "recordedAt",
];

function sanitize(record: OutcomeRecord): OutcomeRecord {
  const out: Record<string, unknown> = {};
  for (const field of ALLOWED_FIELDS) {
    const value = record[field as keyof OutcomeRecord];
    if (value !== undefined) {
      out[field] = value;
    }
  }
  return out as unknown as OutcomeRecord;
}

export class RoutingOutcomeStore {
  private readonly config: OutcomeStoreConfig;

  constructor(config: OutcomeStoreConfig = DEFAULT_OUTCOME_STORE_CONFIG) {
    this.config = config;
  }

  append(record: OutcomeRecord): void {
    const safe = sanitize(record);
    const date = new Date(safe.recordedAt).toISOString().slice(0, 10);
    const dir = nodePath.join(this.config.basePath, date);
    nodeFs.mkdirSync(dir, { recursive: true });
    const filePath = nodePath.join(dir, `${date}.jsonl`);
    const line = JSON.stringify(safe);
    nodeFs.appendFileSync(filePath, line + "\n", "utf8");
  }

  /**
   * Reads all records for a date range. Returns them in file order
   * (append order = chronological). Used by the offline report script.
   */
  readDate(date: string): OutcomeRecord[] {
    const filePath = nodePath.join(this.config.basePath, date, `${date}.jsonl`);
    if (!nodeFs.existsSync(filePath)) return [];
    const content = nodeFs.readFileSync(filePath, "utf8");
    if (!content.trim()) return [];
    return content
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as OutcomeRecord);
  }

  /** Returns the list of date directories present in the store. */
  listDates(): string[] {
    if (!nodeFs.existsSync(this.config.basePath)) return [];
    return nodeFs
      .readdirSync(this.config.basePath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  }
}
