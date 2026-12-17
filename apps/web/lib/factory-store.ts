import { create } from "zustand";
import { subscribeOsStream } from "./sse/os-stream";

export type SubsystemStatus = "loading" | "live" | "stale" | "error" | "offline" | "unavailable";

export interface SubsystemHealth {
  providers: SubsystemStatus;
  queue: SubsystemStatus;
  database: SubsystemStatus;
  scheduler: SubsystemStatus;
  storage: SubsystemStatus;
  drive: SubsystemStatus;
  renderer: SubsystemStatus;
  auth: SubsystemStatus;
  runtime: SubsystemStatus;
}

export interface VideoJob {
  id: string;
  jobId: string;
  topic: string;
  status: "queued" | "processing" | "completed" | "failed" | "purged" | "dead";
  createdAt: string;
  renderDurationSeconds?: number;
  videoUrl?: string | null;
  remoteState?: string;
  artifactSha256?: string;
  telemetry?: any;
}

export interface ProvenanceMetadata {
  source: string;
  measuredAt: string;
  requestId?: string;
}

export interface FactoryState {
  system: {
    containerCpuPct: number;
    containerMemPct: number;
    diskUsagePct: number;
    healthPct: number;
    hardware: any;
    provenance?: ProvenanceMetadata;
  };
  subsystems: SubsystemHealth;
  jobsSummary: {
    total: number;
    completed: number;
    failed: number;
    running: number;
    queued: number;
  };
  jobs: VideoJob[];
  queues: {
    storageQueue: any[];
    storageDead: any[];
    publisherQueue: any[];
    publisherDead: any[];
  };
  activeProviders: any[];
  activeEngines: string[];
  events: any[];
  isLoading: boolean;
  sseConnected: boolean;
  lastUpdated: string | null;
  error: string | null;
  fetchState: () => Promise<void>;
  initSSE: () => void;
  closeSSE: () => void;
}

/**
 * Project an aggregate factory-state payload (from the shared stream or the
 * REST endpoint — they share a shape) into a store patch.
 */
function applyAggregate(data: any, source: string): Partial<FactoryState> {
  const now = new Date().toISOString();
  return {
    system: {
      containerCpuPct: data.system?.cpuUsagePct ?? 0,
      containerMemPct: data.system?.memUsagePct ?? 0,
      diskUsagePct: data.system?.diskUsagePct ?? 0,
      healthPct: data.system?.healthPct ?? 100,
      hardware: data.system?.hardware ?? null,
      provenance: { source, measuredAt: now },
    },
    subsystems: {
      providers: data.activeProviders?.length > 0 ? "live" : "unavailable",
      queue: "live",
      database: "live",
      scheduler: "live",
      storage: "live",
      drive: "live",
      renderer: "live",
      auth: "live",
      runtime: "live",
    },
    jobsSummary: data.jobsSummary || { total: 0, completed: 0, failed: 0, running: 0, queued: 0 },
    jobs: data.jobs || [],
    queues: data.queues || { storageQueue: [], storageDead: [], publisherQueue: [], publisherDead: [] },
    activeProviders: data.activeProviders || [],
    activeEngines: data.activeEngines || [],
    events: data.events || [],
    isLoading: false,
    lastUpdated: now,
    error: null,
  };
}

export const useFactoryStore = create<FactoryState>((set) => {
  let unsubscribeOs: (() => void) | null = null;
  let fetchInFlight = false;

  return {
    system: {
      containerCpuPct: 0,
      containerMemPct: 0,
      diskUsagePct: 0,
      healthPct: 100,
      hardware: null,
    },
    subsystems: {
      providers: "loading",
      queue: "loading",
      database: "loading",
      scheduler: "loading",
      storage: "loading",
      drive: "loading",
      renderer: "loading",
      auth: "live",
      runtime: "loading",
    },
    jobsSummary: {
      total: 0,
      completed: 0,
      failed: 0,
      running: 0,
      queued: 0,
    },
    jobs: [],
    queues: {
      storageQueue: [],
      storageDead: [],
      publisherQueue: [],
      publisherDead: [],
    },
    activeProviders: [],
    activeEngines: [],
    events: [],
    isLoading: true,
    sseConnected: false,
    lastUpdated: null,
    error: null,

    fetchState: async () => {
      if (fetchInFlight) return;
      fetchInFlight = true;
      try {
        const res = await fetch("/api/factory-state");
        if (!res.ok) throw new Error(`HTTP ${res.status}: Failed to load factory state`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error || "Failed to parse factory state");
        set(applyAggregate(data, "/api/factory-state"));
      } catch (err: any) {
        set({
          error: err.message,
          isLoading: false,
          subsystems: {
            providers: "unavailable",
            queue: "unavailable",
            database: "unavailable",
            scheduler: "unavailable",
            storage: "unavailable",
            drive: "unavailable",
            renderer: "unavailable",
            auth: "live",
            runtime: "offline",
          },
        });
      } finally {
        fetchInFlight = false;
      }
    },

    // Subscribe to the one shared OS stream. Idempotent: the first call opens
    // the transport, later calls attach nothing new. The stream owns polling
    // fallback (serverless) and lifecycle teardown (pagehide/beforeunload).
    initSSE: () => {
      if (typeof window === "undefined") return;
      if (unsubscribeOs) return;
      unsubscribeOs = subscribeOsStream({
        onFactoryState: (data) => set(applyAggregate(data, "/api/factory-state/sse")),
        onOpen: () => set({ sseConnected: true }),
        onError: () => set({ sseConnected: false }),
      });
    },

    closeSSE: () => {
      if (unsubscribeOs) {
        unsubscribeOs();
        unsubscribeOs = null;
      }
      set({ sseConnected: false });
    },
  };
});
