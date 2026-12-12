export interface UnhealthyFloorInfo {
  floor: "f01" | "f02" | "f03";
  url: string;
  httpStatus?: number;
  reason: string;
}

export interface FloorHealthPreflightResult {
  ok: boolean;
  skipped?: boolean;
  unhealthyFloors: UnhealthyFloorInfo[];
}

interface FloorProbeTarget {
  floor: "f01" | "f02" | "f03";
  baseUrl?: string;
  healthPath: string;
}

export async function checkFloorHealthPreflight(options: {
  mode?: "admission" | "mission-start";
  timeoutMs?: number;
  force?: boolean;
  env?: Record<string, string | undefined>;
} = {}): Promise<FloorHealthPreflightResult> {
  const mode = options.mode ?? "admission";
  const env = options.env ?? process.env;
  const isProd = env.NODE_ENV === "production";
  const enforceFlag = env.FACTORYOS_ENFORCE_PREFLIGHT === "true";

  // Keep production admission (Vercel) decoupled from local floor health probes unless explicitly enabled.
  // Mission-start preflight on box1 always checks configured floor URLs.
  if (mode === "admission" && isProd && !enforceFlag) {
    return { ok: true, skipped: true, unhealthyFloors: [] };
  }
  // Skip in Vitest unless explicitly forced by a preflight test or env flag.
  if (env.VITEST === "true" && !options.force && !enforceFlag) {
    return { ok: true, skipped: true, unhealthyFloors: [] };
  }

  const allTargets: FloorProbeTarget[] = [
    { floor: "f01", baseUrl: env.FLOOR01_SERVICE_URL, healthPath: "/health" },
    { floor: "f02", baseUrl: env.FLOOR02_SERVICE_URL, healthPath: "/health" },
    { floor: "f03", baseUrl: env.FLOOR03_SERVICE_URL, healthPath: "/v1/assets/health" },
  ];
  const targets = allTargets.filter((t) => Boolean(t.baseUrl?.trim()));

  if (targets.length === 0) {
    return { ok: true, skipped: true, unhealthyFloors: [] };
  }

  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 1500, 200), 10000);
  const unhealthyFloors: UnhealthyFloorInfo[] = [];

  await Promise.all(
    targets.map(async (target) => {
      const url = target.baseUrl!.replace(/\/$/, "") + target.healthPath;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, { method: "GET", signal: controller.signal });
        if (!res.ok) {
          unhealthyFloors.push({
            floor: target.floor,
            url,
            httpStatus: res.status,
            reason: `HTTP ${res.status}`,
          });
        }
      } catch (err) {
        const reason =
          err instanceof DOMException && err.name === "AbortError"
            ? `timeout after ${timeoutMs}ms`
            : err instanceof Error
              ? err.message
              : String(err);
        unhealthyFloors.push({ floor: target.floor, url, reason });
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  return {
    ok: unhealthyFloors.length === 0,
    unhealthyFloors,
  };
}
