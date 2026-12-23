"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, Download, ExternalLink, Lock, ShieldCheck, AlertTriangle } from "lucide-react";

export type FloorStatus = "PENDING" | "ACTIVE" | "PASS" | "FAIL";

export interface FactoryXRayTelemetry {
  floors: Record<string, FloorStatus>;
  merkleCacheHits: number | null;
  dirtyShards: number | null;
  activeWorkers: string[];
  avDriftMs: number | null;
  sha256: string | null;
  f07Verdict: "PENDING" | "PASS" | "FAIL";
  videoUrl: string | null;
  online: boolean;
  wakeState: "IDLE" | "WAKING" | "WARM";
}

const FLOORS = ["F00", "F01", "F02", "F03", "F04", "F05", "F06", "F07"] as const;

const EMPTY_FLOORS: Record<string, FloorStatus> = {
  F00: "PENDING",
  F01: "PENDING",
  F02: "PENDING",
  F03: "PENDING",
  F04: "PENDING",
  F05: "PENDING",
  F06: "PENDING",
  F07: "PENDING",
};

function deriveFloorsFromJobStatus(status?: string): Record<string, FloorStatus> {
  const s = (status || "").toLowerCase();
  if (!s) return { ...EMPTY_FLOORS };
  if (s === "completed" || s === "ready") {
    return Object.fromEntries(FLOORS.map((f) => [f, "PASS"])) as Record<string, FloorStatus>;
  }
  if (s === "failed" || s === "error") {
    return {
      ...EMPTY_FLOORS,
      F00: "PASS",
      F01: "PASS",
      F06: "FAIL",
      F07: "FAIL",
    };
  }
  if (s === "rendering" || s === "running") {
    return {
      ...EMPTY_FLOORS,
      F00: "PASS",
      F01: "PASS",
      F02: "PASS",
      F03: "ACTIVE",
      F04: "PENDING",
      F05: "PENDING",
      F06: "PENDING",
      F07: "PENDING",
    };
  }
  return { ...EMPTY_FLOORS, F00: "ACTIVE" };
}

interface FactoryXRayPanelProps {
  jobId: string | null;
  onStatusChange?: (status: "idle" | "active" | "pass" | "fail") => void;
  className?: string;
}

export const FactoryXRayPanel: React.FC<FactoryXRayPanelProps> = ({
  jobId,
  onStatusChange,
  className = "",
}) => {
  const [expanded, setExpanded] = useState(Boolean(jobId));
  const [telemetry, setTelemetry] = useState<FactoryXRayTelemetry>({
    floors: { ...EMPTY_FLOORS },
    merkleCacheHits: null,
    dirtyShards: null,
    activeWorkers: [],
    avDriftMs: null,
    sha256: null,
    f07Verdict: "PENDING",
    videoUrl: null,
    online: false,
    wakeState: "IDLE",
  });

  useEffect(() => {
    if (jobId) setExpanded(true);
  }, [jobId]);

  useEffect(() => {
    let closed = false;
    let factoryES: EventSource | null = null;
    let controlES: EventSource | null = null;

    const applySnapshot = (payload: any) => {
      if (closed || !payload) return;
      const jobs: any[] = Array.isArray(payload.jobs) ? payload.jobs : [];
      const job = jobId ? jobs.find((j) => j.jobId === jobId || j.id === jobId) : jobs[0];
      const status = (job?.status || "").toLowerCase();
      const jobTele = job?.telemetry || {};

      const isPass = status === "completed" || status === "ready" || jobTele.f07_verdict === "PASS";
      const isFail = status === "failed" || status === "error" || jobTele.f07_verdict === "FAIL";
      const rawWorkers: string[] = Array.isArray(jobTele.active_workers)
        ? jobTele.active_workers
        : Array.isArray(payload.activeWorkers)
        ? payload.activeWorkers
        : [];
      const workers = rawWorkers.filter((w) => !/box9/i.test(w));

      // Real worker wake state derived only from live telemetry (never fabricated).
      const rawWakeState = String(payload.wake_state || payload.wakeState || "").toUpperCase();
      const wakeState: "IDLE" | "WAKING" | "WARM" =
        rawWakeState === "WAKING" || rawWakeState === "WARM"
          ? (rawWakeState as "WAKING" | "WARM")
          : workers.length > 0
          ? "WARM"
          : status === "queued" || status === "rendering" || status === "running"
          ? "WAKING"
          : "IDLE";

      setTelemetry({
        floors: jobTele.floors || deriveFloorsFromJobStatus(status),
        merkleCacheHits: typeof jobTele.merkle_cache_hits === "number" ? jobTele.merkle_cache_hits : null,
        dirtyShards: typeof jobTele.dirty_shards === "number" ? jobTele.dirty_shards : null,
        activeWorkers: workers,
        avDriftMs: typeof jobTele.av_drift_ms === "number" ? jobTele.av_drift_ms : null,
        sha256: typeof jobTele.sha256 === "string" ? jobTele.sha256 : null,
        f07Verdict: isPass ? "PASS" : isFail ? "FAIL" : "PENDING",
        videoUrl: isPass && typeof job?.videoUrl === "string" && job.videoUrl ? job.videoUrl : null,
        online: true,
        wakeState,
      });

      if (onStatusChange) {
        if (isPass) onStatusChange("pass");
        else if (isFail) onStatusChange("fail");
        else if (jobId) onStatusChange("active");
        else onStatusChange("idle");
      }
    };

    try {
      factoryES = new EventSource("/api/factory-state/sse");
      factoryES.onmessage = (evt) => {
        try {
          applySnapshot(JSON.parse(evt.data));
        } catch {}
      };
      factoryES.onerror = () => {
        if (!closed) setTelemetry((prev) => ({ ...prev, online: false }));
      };
    } catch {
      setTelemetry((prev) => ({ ...prev, online: false }));
    }

    const cpUrl = process.env.NEXT_PUBLIC_SF_CONTROL_PLANE_URL;
    if (cpUrl) {
      fetch(`${cpUrl}/api/v1/xray`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) applySnapshot(data);
        })
        .catch(() => {});
      try {
        controlES = new EventSource(`${cpUrl}/api/v1/events/sse`);
        controlES.onmessage = (evt) => {
          try {
            applySnapshot(JSON.parse(evt.data));
          } catch {}
        };
      } catch {}
    }

    return () => {
      closed = true;
      factoryES?.close();
      controlES?.close();
    };
  }, [jobId, onStatusChange]);

  const verdictBadgeClass =
    telemetry.f07Verdict === "PASS"
      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
      : telemetry.f07Verdict === "FAIL"
      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
      : "bg-white/[0.05] text-[#A8B2C1] border-white/10";

  return (
    <section
      className={`w-full max-w-2xl mx-auto rounded-2xl border border-white/10 bg-[#05070B] text-[#F5F7FA] overflow-hidden ${className}`}
      style={{ fontFamily: "Inter, system-ui, sans-serif" }}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${
              telemetry.online ? "bg-[#0A84FF]" : "bg-rose-500"
            }`}
          />
          <span className="text-xs font-semibold tracking-tight truncate">
            Factory X-Ray {jobId ? `· ${jobId.slice(0, 12)}` : "· Idle"}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] border tabular-nums ${
              telemetry.online
                ? "bg-[#0A84FF]/15 text-[#60A5FA] border-[#0A84FF]/30"
                : "bg-rose-500/15 text-rose-300 border-rose-500/30"
            }`}
            style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace" }}
          >
            {telemetry.online ? "LIVE" : "OFFLINE"}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] border tabular-nums ${
              telemetry.wakeState === "WARM"
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                : telemetry.wakeState === "WAKING"
                ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                : "bg-white/[0.05] text-[#A8B2C1] border-white/10"
            }`}
            style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace" }}
            title="Real InstaBox worker wake state from live telemetry"
          >
            {telemetry.wakeState}
          </span>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[#A8B2C1] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[#A8B2C1] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-4 pb-4 pt-2 space-y-3 border-t border-white/10">
          {/* 1. Live F00-F07 DAG Strip */}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#A8B2C1] mb-1.5">
              F00–F07 Pipeline DAG
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
              {FLOORS.map((floor) => {
                const st = telemetry.floors[floor] || "PENDING";
                const cls =
                  st === "PASS"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : st === "ACTIVE"
                    ? "border-[#0A84FF] bg-[#0A84FF]/20 text-white"
                    : st === "FAIL"
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                    : "border-white/10 bg-white/[0.02] text-[#6B7280]";
                return (
                  <div
                    key={floor}
                    className={`rounded-lg border px-1.5 py-1.5 text-center tabular-nums ${cls}`}
                    style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace" }}
                  >
                    <div className="text-[10px] font-bold">{floor}</div>
                    <div className="text-[9px] leading-tight">{st}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 2. Merkle Cache & Active Worker Strip */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-[11px] tabular-nums"
            style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace" }}
          >
            <div className="flex items-center gap-3">
              <span className="text-[#A8B2C1]">
                merkle_hits: <strong className="text-white">{telemetry.merkleCacheHits ?? "—"}</strong>
              </span>
              <span className="text-[#A8B2C1]">
                dirty_shards: <strong className="text-white">{telemetry.dirtyShards ?? "—"}</strong>
              </span>
            </div>
            <div className="text-[#A8B2C1] truncate">
              workers:{" "}
              <strong className="text-white">
                {(Array.isArray(telemetry.activeWorkers) ? telemetry.activeWorkers : []).join(", ") || "none"}
              </strong>
            </div>
          </div>

          {/* 3. F07 Physical Verification Receipt */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-[11px]">
            <div className="flex items-center gap-2 min-w-0">
              {telemetry.f07Verdict === "FAIL" ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />
              )}
              <span
                className="text-[#A8B2C1] tabular-nums truncate"
                style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace" }}
              >
                av_drift_ms: <strong className="text-white">{telemetry.avDriftMs ?? "—"}</strong> · sha256:{" "}
                <strong className="text-white">
                  {telemetry.sha256 ? `${telemetry.sha256.slice(0, 12)}…` : "—"}
                </strong>
              </span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold tabular-nums ${verdictBadgeClass}`}
              style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace" }}
            >
              F07 {telemetry.f07Verdict}
            </span>
          </div>

          {/* 4. Final Video Delivery Slot */}
          {telemetry.f07Verdict === "PASS" && telemetry.videoUrl ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-3 flex flex-col sm:flex-row items-center gap-3">
              <video
                src={telemetry.videoUrl}
                controls
                playsInline
                className="w-36 aspect-[9/16] rounded-lg bg-black border border-white/10 shrink-0"
              />
              <div className="flex flex-col gap-2 w-full">
                <div className="text-xs font-semibold text-emerald-300">
                  F07 Passed — Final MP4 Ready
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={telemetry.videoUrl}
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0A84FF] text-white text-xs font-semibold hover:bg-[#0A84FF]/90"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download MP4
                  </a>
                  <Link
                    href={jobId ? `/media/library?highlight=${encodeURIComponent(jobId)}` : "/media/library"}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs font-semibold text-white hover:bg-white/10"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in Library
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-3 py-2.5 flex items-center gap-2 text-[11px] text-[#A8B2C1]">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Final MP4 delivery slot locked until F07 physical verification passes with a valid video URL.
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
