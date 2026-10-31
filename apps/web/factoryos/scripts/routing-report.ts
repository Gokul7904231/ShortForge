/**
 * ShortForge / FactoryOS — Wave 8 Offline Routing Report
 *
 * Reads the append-only JSONL outcome store and produces per-category
 * comparison tables: pattern success rate, average latency, average cost,
 * escalation frequency, and validation failure rate.
 *
 * Read-only: does not write, mutate, or spend. Run with:
 *   npx vite-node factoryos/scripts/routing-report.ts [days=7]
 *
 * WARNING: this report consumes only recorded outcomes. It never invokes
 * model providers. Model qualification scores in the report are historical
 * evidence only, never live measurements.
 */

import * as nodeFs from "node:fs";
import * as nodePath from "node:path";
import type { OutcomeRecord } from "../core/routing/RoutingOutcomeStore";

const configPath = nodePath.resolve(
  __dirname,
  "../../..",
  "data",
  "factoryos_state",
  "routing_outcomes",
);

const days = Number.parseInt(process.argv[2] ?? "7", 10);
const sinceDate = new Date();
sinceDate.setDate(sinceDate.getDate() - days);
const sinceISO = sinceDate.toISOString().slice(0, 10);

function collectRecords(): OutcomeRecord[] {
  if (!nodeFs.existsSync(configPath)) {
    console.error(`[routing-report] No outcome store at ${configPath}`);
    return [];
  }
  const records: OutcomeRecord[] = [];
  for (const dir of nodeFs.readdirSync(configPath, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    if (dir.name < sinceISO) continue;
    const filePath = nodePath.join(configPath, dir.name, `${dir.name}.jsonl`);
    if (!nodeFs.existsSync(filePath)) continue;
    const content = nodeFs.readFileSync(filePath, "utf8");
    for (const line of content.trim().split("\n")) {
      if (!line) continue;
      try {
        records.push(JSON.parse(line) as OutcomeRecord);
      } catch {
        // Skip malformed lines.
      }
    }
  }
  return records;
}

interface CategoryStats {
  category: string;
  pattern: string;
  effort: string;
  total: number;
  success: number;
  avgLatencyMs: number;
  avgCostUsd: number;
  avgEscalationCount: number;
  avgEstimatedCostUsd: number;
}

function computeStats(records: OutcomeRecord[]): CategoryStats[] {
  const map = new Map<string, CategoryStats>();
  for (const record of records) {
    const key = `${record.category}|${record.pattern}|${record.effort}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        category: record.category,
        pattern: record.pattern,
        effort: record.effort,
        total: 1,
        success: record.validationValid ? 1 : 0,
        avgLatencyMs: record.latencyMs,
        avgCostUsd: record.actualCostUsd,
        avgEscalationCount: record.escalationCount,
        avgEstimatedCostUsd: record.estimatedCostUsd,
      });
    } else {
      const prev = existing;
      const nextTotal = prev.total + 1;
      prev.avgLatencyMs =
        (prev.avgLatencyMs * prev.total + record.latencyMs) / nextTotal;
      prev.avgCostUsd =
        (prev.avgCostUsd * prev.total + record.actualCostUsd) / nextTotal;
      prev.avgEscalationCount =
        (prev.avgEscalationCount * prev.total + record.escalationCount) /
        nextTotal;
      prev.avgEstimatedCostUsd =
        (prev.avgEstimatedCostUsd * prev.total + record.estimatedCostUsd) /
        nextTotal;
      prev.success += record.validationValid ? 1 : 0;
      prev.total = nextTotal;
    }
  }
  return [...map.values()].sort((a, b) => {
    if (a.category !== b.category) {
      return a.category.localeCompare(b.category);
    }
    if (a.pattern !== b.pattern) return a.pattern.localeCompare(b.pattern);
    return a.effort.localeCompare(b.effort);
  });
}

function printTable(stats: CategoryStats[]): void {
  if (stats.length === 0) {
    console.log("No routing outcomes in the requested period.");
    return;
  }

  const headers = [
    "Category",
    "Pattern",
    "Effort",
    "N",
    "Success%",
    "AvgLat(ms)",
    "AvgCost($)",
    "AvgEsc",
    "AvgEstCost($)",
  ];
  const widths = headers.map((h) => Math.max(h.length, 10));
  const printRow = (cells: string[]): void => {
    const line = cells
      .map((c, i) => c.padEnd(widths[i] ?? 10))
      .join(" | ");
    console.log(`| ${line} |`);
  };

  printRow(headers);
  console.log("|" + widths.map((w) => "-".repeat(w + 2)).join("+") + "|");
  for (const s of stats) {
    printRow([
      s.category,
      s.pattern,
      s.effort,
      String(s.total),
      `${((s.success / s.total) * 100).toFixed(1)}`,
      `${Math.round(s.avgLatencyMs)}`,
      `${s.avgCostUsd.toFixed(6)}`,
      `${s.avgEscalationCount.toFixed(2)}`,
      `${s.avgEstimatedCostUsd.toFixed(6)}`,
    ]);
  }
}

const records = collectRecords();
console.log(
  `[routing-report] ${records.length} outcome record(s) since ${sinceISO}`,
);
const stats = computeStats(records);
printTable(stats);
