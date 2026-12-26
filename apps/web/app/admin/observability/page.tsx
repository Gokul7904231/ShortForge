"use client";

import React, { useEffect, useState } from "react";
import type {
  AgentEvalReceipt,
  AgentObservabilitySummary,
  AgentObservabilityWindow,
  AgentRunRecord,
  AgentScorecard,
} from "@/factoryos/core/observability/AgentObservabilityContracts";

type SummaryResponse = AgentObservabilitySummary & {
  langfuseConfigured?: boolean;
  langfuseTraceUrl?: string | null;
  xray?: {
    activeWorkers?: string[];
    f07_verified?: boolean;
    av_drift_ms?: number;
  } | null;
};

type TabKey = "scorecards" | "traces" | "tokens" | "fleet";

function fmtPct(v: number | null): string {
  return v === null || !Number.isFinite(v) ? "UNMEASURED" : `${v.toFixed(1)}%`;
}

function fmtMs(v: number | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(v) ? "UNMEASURED" : `${Math.round(v)} ms`;
}

function statusClass(status: AgentScorecard["status"]): string {
  switch (status) {
    case "HEALTHY":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
    case "DEGRADED":
      return "bg-amber-500/15 text-amber-300 border-amber-500/30";
    case "FAILING":
      return "bg-rose-500/15 text-rose-300 border-rose-500/30";
    default:
      return "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
  }
}

export default function AdminObservabilityPage() {
  const [windowParam, setWindowParam] = useState<AgentObservabilityWindow>("24h");
  const [tab, setTab] = useState<TabKey>("scorecards");
  const [data, setData] = useState<SummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [tierBResult, setTierBResult] = useState<string | null>(null);

  async function load(win: AgentObservabilityWindow) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/observability/summary?window=${win}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      setData((await res.json()) as SummaryResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load telemetry");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(windowParam);
  }, [windowParam]);

  async function triggerTierB(runId: string) {
    setTierBResult("Running Tier B audit...");
    try {
      const res = await fetch("/api/admin/observability/eval/tier-b", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setTierBResult(`Tier B recorded: ${(body.receipt as AgentEvalReceipt)?.verdict ?? "DONE"}`);
      void load(windowParam);
    } catch (err) {
      setTierBResult(err instanceof Error ? err.message : "Tier B failed");
    }
  }

  const activeWorkers = data?.xray?.activeWorkers ?? [];

  return (
    <div className="min-h-screen bg-[#05070B] text-zinc-100 p-6 md:p-8 space-y-6">
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Agent Observability
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            W3C distributed traces, deterministic Tier A evals, and fleet health.
            Unmeasured metrics are reported explicitly as <code className="text-zinc-300">UNMEASURED</code>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(["24h", "7d"] as const).map((w) => (
            <button
              key={w}
              onClick={() => setWindowParam(w)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                windowParam === w
                  ? "bg-white text-black border-white"
                  : "bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700"
              }`}
            >
              {w}
            </button>
          ))}
          <button
            onClick={() => void load(windowParam)}
            className="px-3 py-1.5 rounded-md text-xs font-medium bg-zinc-900 text-zinc-300 border border-zinc-800 hover:border-zinc-700"
          >
            Refresh
          </button>
          {data?.langfuseConfigured && data.langfuseTraceUrl ? (
            <a
              href={data.langfuseTraceUrl}
              target="_blank"
              rel="noreferrer"
              className="px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25"
            >
              Open in Langfuse →
            </a>
          ) : (
            <span className="px-2.5 py-1.5 rounded-md text-[11px] font-mono bg-zinc-900 text-zinc-400 border border-zinc-800">
              Configure LANGFUSE_* env vars
            </span>
          )}
        </div>
      </header>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          Error loading observability summary: {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-24 rounded-lg bg-zinc-900/70 border border-zinc-800 animate-pulse" />
          ))}
        </div>
      ) : data ? (
        <>
          <section className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <KpiCard label="Active Agents" value={String(data.kpis.activeAgents)} />
            <KpiCard label="Total Runs" value={String(data.kpis.totalRuns)} />
            <KpiCard label="Eval Pass Rate" value={fmtPct(data.kpis.evalPassRatePct)} />
            <KpiCard label="Avg Latency" value={fmtMs(data.kpis.avgLatencyMs)} />
            <KpiCard
              label="Active Workers"
              value={data.xray ? String(activeWorkers.length) : "UNMEASURED"}
            />
          </section>

          <nav className="flex items-center gap-2 border-b border-zinc-800/80 pb-2 overflow-x-auto">
            {(
              [
                ["scorecards", "Agent Scorecards"],
                ["traces", "Mission Traces"],
                ["tokens", "Token & Cost Economy"],
                ["fleet", "Fleet & F07 Health"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  tab === key
                    ? "bg-zinc-800 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {tierBResult && (
            <div className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-200">
              {tierBResult}
            </div>
          )}

          {tab === "scorecards" && (
            <section className="rounded-lg border border-zinc-800 bg-zinc-950 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-800 text-zinc-400">
                  <tr>
                    <th className="py-3 px-4 font-medium">Agent</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium">Runs</th>
                    <th className="py-3 px-4 font-medium">Success Rate</th>
                    <th className="py-3 px-4 font-medium">Eval Pass Rate</th>
                    <th className="py-3 px-4 font-medium">Avg / P95</th>
                    <th className="py-3 px-4 font-medium">Retries</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900 font-mono tabular-nums">
                  {data.scorecards.map((sc) => (
                    <tr
                      key={sc.agentId}
                      onClick={() =>
                        setSelectedAgent(selectedAgent === sc.agentId ? null : sc.agentId)
                      }
                      className="hover:bg-zinc-900/50 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-sans font-medium text-zinc-100">
                        {sc.agentId}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[10px] font-sans font-medium ${statusClass(sc.status)}`}
                        >
                          {sc.status}
                        </span>
                      </td>
                      <td className="py-3 px-4">{sc.totalRuns}</td>
                      <td className="py-3 px-4">{fmtPct(sc.successRatePct)}</td>
                      <td className="py-3 px-4">{fmtPct(sc.evalPassRatePct)}</td>
                      <td className="py-3 px-4">
                        {fmtMs(sc.avgLatencyMs)} / {fmtMs(sc.p95LatencyMs)}
                      </td>
                      <td className="py-3 px-4">{sc.retries}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {tab === "traces" && (
            <section className="rounded-lg border border-zinc-800 bg-zinc-950 p-4 space-y-3">
              {data.recentRuns.length === 0 ? (
                <p className="text-sm text-zinc-400">
                  NO_DATA — no instrumented agent runs recorded in this window.
                </p>
              ) : (
                data.recentRuns.map((run: AgentRunRecord) => (
                  <div
                    key={run.runId}
                    className="flex flex-col md:flex-row md:items-center justify-between gap-2 border border-zinc-800/80 rounded-md p-3 bg-zinc-900/40 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-medium text-zinc-100">
                        {run.agentId}{" "}
                        <span className="font-mono text-zinc-500">({run.runId})</span>
                      </div>
                      <div className="font-mono text-zinc-400">
                        mission={run.missionId ?? "NO_DATA"} · status={run.status} ·{" "}
                        {fmtMs(run.latencyMs)}
                      </div>
                    </div>
                    <button
                      onClick={() => void triggerTierB(run.runId)}
                      className="px-2.5 py-1 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 self-start md:self-auto"
                    >
                      Run Tier B Eval
                    </button>
                  </div>
                ))
              )}
            </section>
          )}

          {tab === "tokens" && (
            <section className="rounded-lg border border-zinc-800 bg-zinc-950 p-4 text-sm text-zinc-300 space-y-2">
              <p>
                Real provider token usage is tagged as{" "}
                <code className="text-emerald-300">PROVIDER_REPORTED</code>. Legacy
                character-based estimates are tagged{" "}
                <code className="text-amber-300">ESTIMATED</code>.
              </p>
              <p className="font-mono text-xs text-zinc-400">
                Data source: {data.dataSource} · Recorded runs: {data.kpis.totalRuns}
              </p>
            </section>
          )}

          {tab === "fleet" && (
            <section className="rounded-lg border border-zinc-800 bg-zinc-950 p-4 space-y-3 text-sm">
              <div className="font-mono text-xs text-zinc-300">
                F07 verified:{" "}
                {data.xray ? String(Boolean(data.xray.f07_verified)) : "UNMEASURED"} ·
                A/V drift:{" "}
                {data.xray && typeof data.xray.av_drift_ms === "number"
                  ? `${data.xray.av_drift_ms} ms`
                  : "UNMEASURED"}
              </div>
              <div className="text-xs text-zinc-400">
                Active workers:{" "}
                {data.xray
                  ? activeWorkers.length > 0
                    ? activeWorkers.join(", ")
                    : "NO_DATA"
                  : "UNMEASURED (controller unreachable)"}
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}

function KpiCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-4">
      <div className="text-xs text-zinc-400">{label}</div>
      <div className="text-xl font-semibold font-mono tabular-nums text-white mt-1">
        {value}
      </div>
    </div>
  );
}
