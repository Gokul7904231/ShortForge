/**
 * InstaBox wake client — the only sanctioned way to resume a paused sandbox.
 * POST /v1/machines/{id}/wake (verified live: suspended -> running, 200).
 */

export interface WakeResult {
  ok: boolean;
  status?: number;
  state?: string;
  reason?: string;
  cooldownUntil?: string;
}

const DEFAULT_API_URL = "https://api.instabox.sh";
const DEFAULT_TIMEOUT_MS = 20_000;

function apiUrl(): string {
  return (process.env.INSTABOX_API_URL || process.env.INSTABOX_SERVER || DEFAULT_API_URL).replace(/\/+$/, "");
}

export async function wakeMachine(
  machineIdOrName: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<WakeResult> {
  const apiKey = process.env.INSTABOX_API_KEY;
  if (!apiKey) {
    return { ok: false, reason: "INSTABOX_API_KEY is not configured; cannot wake the orchestrator" };
  }
  if (!machineIdOrName) {
    return { ok: false, reason: "No machine id configured to wake" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${apiUrl()}/v1/machines/${encodeURIComponent(machineIdOrName)}/wake`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: "{}",
      signal: controller.signal,
    });
    const body: any = await res.json().catch(() => ({}));

    if (!res.ok) {
      const code = body?.error?.code;
      return {
        ok: false,
        status: res.status,
        reason: body?.error?.message || `wake failed with HTTP ${res.status}`,
        cooldownUntil: code === "machine_cooldown" ? body?.error?.cooldownUntil : undefined,
      };
    }
    return { ok: true, status: res.status, state: body?.state };
  } catch (err: any) {
    return {
      ok: false,
      reason:
        err?.name === "AbortError"
          ? `wake timed out after ${timeoutMs}ms`
          : err?.message || "wake request failed",
    };
  } finally {
    clearTimeout(timer);
  }
}
