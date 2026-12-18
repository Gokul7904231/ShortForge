/**
 * Shared 2-Tier InstaBox Wake Client
 * - /wake -> /resume -> /start automatic fallback
 * - Multi-org API key resolution via INSTABOX_MACHINE_KEYS + INSTABOX_API_KEY
 * - Strict box9 permanent exclusion
 * - 3-Tier cascade: box1_awake -> peer_wake -> vercel_direct
 */

import { createHash } from "node:crypto";

export const BLOCKED_INSTABOX_NODES = new Set(["box9", "instabox-box9"]);
export const TARGET_WORKER_NODES = [
  "box2",
  "box3",
  "box4",
  "box5",
  "box6",
  "box7",
  "box8",
  "box10",
  "box11",
  "box12",
  "box13",
] as const;

const DEFAULT_API_URL = "https://api.instabox.sh";
const FALLBACK_HTTP_STATUSES = new Set([400, 409, 422]);

export type WakeAction = "wake" | "resume" | "start" | "blocked";

export interface WakeMachineOptions {
  nodeId?: string;
  timeoutMs?: number;
  idempotencyKey?: string;
  apiUrl?: string;
}

export interface WakeMachineResult {
  ok: boolean;
  actionUsed: WakeAction;
  httpStatus?: number;
  machineId: string;
  reason?: string;
}

export interface WakeCascadeOptions {
  orchestratorUrl?: string;
  healthTimeoutMs?: number;
  peerTimeoutMs?: number;
  peerUrls?: string[];
  targetWorkers?: string[];
}

export interface WakeCascadeResult {
  tier: "box1_awake" | "peer_wake" | "vercel_direct";
  waking: string[];
  peerNode?: string;
  result?: WakeMachineResult;
}

export function isBlockedInstaBoxNode(nodeOrMachine: string): boolean {
  const normalized = String(nodeOrMachine || "").trim().toLowerCase();
  if (!normalized) return false;
  if (BLOCKED_INSTABOX_NODES.has(normalized)) return true;
  const mapRaw = process.env.INSTABOX_MACHINE_MAP_JSON;
  if (mapRaw) {
    try {
      const map = JSON.parse(mapRaw) as Record<string, string>;
      if (map.box9 && map.box9.trim().toLowerCase() === normalized) return true;
    } catch {
      // ignore malformed optional JSON
    }
  }
  return false;
}

export function resolveMachineId(nodeOrMachineId: string): string {
  const raw = String(nodeOrMachineId || "").trim();
  if (!raw) return "";
  if (isBlockedInstaBoxNode(raw)) return "";

  const lower = raw.toLowerCase();
  if (lower === "box1" && process.env.INSTABOX_ORCHESTRATOR_MACHINE?.trim()) {
    return process.env.INSTABOX_ORCHESTRATOR_MACHINE.trim();
  }

  const mapRaw = process.env.INSTABOX_MACHINE_MAP_JSON;
  if (mapRaw) {
    try {
      const map = JSON.parse(mapRaw) as Record<string, string>;
      const mapped = map[raw] || map[lower] || map[lower.replace(/^instabox-/, "")];
      if (typeof mapped === "string" && mapped.trim()) {
        return mapped.trim();
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return raw;
}

export function resolveApiKeyForMachine(nodeId: string, machineId: string): string {
  const keysRaw = process.env.INSTABOX_MACHINE_KEYS;
  if (keysRaw) {
    try {
      const map = JSON.parse(keysRaw) as Record<string, string>;
      const candidates = [nodeId, nodeId.toLowerCase(), machineId];
      for (const k of candidates) {
        if (k && typeof map[k] === "string" && map[k].trim()) {
          return map[k].trim();
        }
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return (process.env.INSTABOX_API_KEY || "").trim();
}

export async function wakeMachine(
  machineIdOrNode: string,
  apiKey?: string,
  options: WakeMachineOptions = {},
): Promise<WakeMachineResult> {
  const rawId = String(machineIdOrNode || "").trim();
  if (!rawId || isBlockedInstaBoxNode(rawId) || isBlockedInstaBoxNode(options.nodeId || "")) {
    return {
      ok: false,
      actionUsed: "blocked",
      httpStatus: 403,
      machineId: rawId,
      reason: "box9 is permanently excluded from wake operations.",
    };
  }

  const resolvedMachineId = resolveMachineId(rawId);
  if (!resolvedMachineId || isBlockedInstaBoxNode(resolvedMachineId)) {
    return {
      ok: false,
      actionUsed: "blocked",
      httpStatus: 403,
      machineId: rawId,
      reason: "Target machine ID is missing or blocked.",
    };
  }

  const key = (apiKey || resolveApiKeyForMachine(options.nodeId || rawId, resolvedMachineId)).trim();
  if (!key) {
    return {
      ok: false,
      actionUsed: "wake",
      machineId: resolvedMachineId,
      reason: "INSTABOX_API_KEY is not configured.",
    };
  }

  const baseUrl = (
    options.apiUrl ||
    process.env.INSTABOX_API_URL ||
    process.env.INSTABOX_SERVER ||
    DEFAULT_API_URL
  ).replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 15_000;
  const actions: Array<"wake" | "resume" | "start"> = ["wake", "resume", "start"];
  let lastStatus: number | undefined;
  let lastReason = "wake failed";

  for (const action of actions) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const idemKey =
      options.idempotencyKey ||
      createHash("sha256")
        .update(`${resolvedMachineId}:${action}:${Math.floor(Date.now() / 10_000)}`)
        .digest("hex")
        .slice(0, 24);

    try {
      const res = await fetch(
        `${baseUrl}/v1/machines/${encodeURIComponent(resolvedMachineId)}/${action}`,
        {
          method: "POST",
          headers: {
            "X-API-Key": key,
            "Idempotency-Key": idemKey,
            "Content-Type": "application/json",
          },
          body: "{}",
          signal: controller.signal,
        },
      );
      lastStatus = res.status;
      if (res.ok) {
        return {
          ok: true,
          actionUsed: action,
          httpStatus: res.status,
          machineId: resolvedMachineId,
        };
      }
      const errBody: any = await res.json().catch(() => ({}));
      lastReason = errBody?.error?.message || errBody?.message || `HTTP ${res.status}`;
      if (!FALLBACK_HTTP_STATUSES.has(res.status)) {
        return {
          ok: false,
          actionUsed: action,
          httpStatus: res.status,
          machineId: resolvedMachineId,
          reason: lastReason,
        };
      }
    } catch (err: any) {
      lastReason =
        err?.name === "AbortError"
          ? `${action} timed out after ${timeoutMs}ms`
          : err?.message || `${action} request failed`;
      return {
        ok: false,
        actionUsed: action,
        httpStatus: lastStatus,
        machineId: resolvedMachineId,
        reason: lastReason,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    actionUsed: "start",
    httpStatus: lastStatus,
    machineId: resolvedMachineId,
    reason: lastReason,
  };
}

export async function probeOrchestratorHealth(
  orchestratorUrl: string,
  timeoutMs = 3000,
): Promise<boolean> {
  const base = String(orchestratorUrl || "").trim().replace(/\/+$/, "");
  if (!base) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/api/health`, {
      method: "GET",
      signal: controller.signal,
    });
    return res.status === 200;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function resolvePeerUrls(override?: string[]): string[] {
  const rawList =
    override ||
    (process.env.INSTABOX_PEER_URLS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  return rawList.filter((u) => !isBlockedInstaBoxNode(u) && !u.toLowerCase().includes("box9"));
}

export async function wakeFleetCascade(
  options: WakeCascadeOptions = {},
): Promise<WakeCascadeResult> {
  const orchestratorUrl = (options.orchestratorUrl ?? process.env.ORCHESTRATOR_URL ?? "").trim().replace(/\/+$/, "");
  const healthTimeoutMs = options.healthTimeoutMs ?? 3000;
  const peerTimeoutMs = options.peerTimeoutMs ?? 2000;

  const targetWorkers = (options.targetWorkers || []).filter((w) => !isBlockedInstaBoxNode(w));

  // Tier 1: Fast path — box1 already awake
  if (orchestratorUrl && (await probeOrchestratorHealth(orchestratorUrl, healthTimeoutMs))) {
    return { tier: "box1_awake", waking: [] };
  }

  // Tier 2: Peer wake via any reachable awake worker public URL (zero-key wake-ping + optional /peer-wake)
  const peerUrls = resolvePeerUrls(options.peerUrls);
  const peerSecret = (
    process.env.INSTABOX_PEER_WAKE_SECRET ||
    process.env.INSTABOX_WORKER_SECRET ||
    ""
  ).trim();

  if (peerUrls.length > 0) {
    const wakeTargets = Array.from(new Set(["box1", ...targetWorkers])).filter(
      (t) => !isBlockedInstaBoxNode(t),
    );
    for (const peerUrl of peerUrls) {
      const cleanPeer = peerUrl.replace(/\/+$/, "");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), peerTimeoutMs);
      try {
        const res = peerSecret
          ? await fetch(`${cleanPeer}/peer-wake`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${peerSecret}`,
                "x-instabox-secret": peerSecret,
              },
              body: JSON.stringify({ targets: wakeTargets }),
              signal: controller.signal,
            })
          : await fetch(`${cleanPeer}/health`, {
              method: "GET",
              signal: controller.signal,
            });
        if (res.ok) {
          if (orchestratorUrl) {
            void probeOrchestratorHealth(orchestratorUrl, 1500).catch(() => {});
          }
          return {
            tier: "peer_wake",
            peerNode: cleanPeer,
            waking: wakeTargets,
          };
        }
      } catch {
        // try next peer
      } finally {
        clearTimeout(timer);
      }
    }
  }

  // Tier 3: Direct Vercel Zero-API-Key Wake-on-Use ping to box1 public URL
  if (orchestratorUrl) {
    void probeOrchestratorHealth(orchestratorUrl, 2500).catch(() => {});
  }

  // Optional secondary REST /wake fallback only when machine ID + API key are both configured
  const box1Machine = resolveMachineId("box1");
  const hasRestKey = Boolean(
    box1Machine &&
      box1Machine !== "box1" &&
      resolveApiKeyForMachine("box1", box1Machine),
  );
  const result = hasRestKey
    ? await wakeMachine(box1Machine, undefined, {
        nodeId: "box1",
        timeoutMs: 3500,
      })
    : {
        ok: true,
        actionUsed: "wake" as const,
        httpStatus: 202,
        machineId: orchestratorUrl || "box1",
        reason: "zero_key_url_wake_ping_dispatched",
      };
  return {
    tier: "vercel_direct",
    waking: ["box1"],
    result,
  };
}
