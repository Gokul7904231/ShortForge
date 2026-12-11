import { execFile } from "node:child_process";

/**
 * Keyless worker wake: the InstaBox SSH gateway resumes a suspended machine on
 * connect, so an SSH handshake is the wake call. No lifecycle API key needed.
 */
export const WAKE_ATTEMPTS = 2;
const DEFAULT_WAKE_TIMEOUT_MS = 90_000;
const DEFAULT_POLL_INTERVAL_MS = 3_000;

export function isWorkerWakeEnabled(): boolean {
  const flag = (process.env.INSTABOX_WAKE_ENABLED || "").trim().toLowerCase();
  if (flag === "false") return false;
  // Waking needs a usable SSH identity; without one this would just hang for
  // 90s and turn a routing miss into a timeout.
  if (flag === "true") return true;
  return Boolean(
    (process.env.INSTABOX_WAKE_SSH_KEY || process.env.INSTABOX_WAKE_SSH_CONFIG || "").trim(),
  );
}

function sshWake(nodeId: string): Promise<boolean> {
  const key = (process.env.INSTABOX_WAKE_SSH_KEY || "").trim();
  const config = (process.env.INSTABOX_WAKE_SSH_CONFIG || "").trim();
  const args = [
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=75",
    "-o", "StrictHostKeyChecking=no",
    "-o", "UserKnownHostsFile=/dev/null",
  ];
  if (config) args.push("-F", config);
  if (key) args.push("-i", key);
  args.push(nodeId, "true");
  return new Promise((resolve) => {
    execFile("ssh", args, { timeout: 85_000 }, (err) => resolve(!err));
  });
}

async function wakeWithRetries(nodeId: string): Promise<boolean> {
  for (let attempt = 1; attempt <= WAKE_ATTEMPTS; attempt++) {
    if (await sshWake(nodeId)) return true;
  }
  return false;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One wake cycle at a time; concurrent dispatches share it instead of stampeding the fleet. */
let wakeCycle: Promise<boolean> | null = null;

export async function ensureWorkerCapacity(opts: {
  nodeIds: string[];
  hasCapacity: () => boolean;
  wakeTimeoutMs?: number;
  pollIntervalMs?: number;
}): Promise<boolean> {
  const { nodeIds, hasCapacity } = opts;
  if (hasCapacity()) return true;
  if (!isWorkerWakeEnabled() || nodeIds.length === 0) return false;

  if (!wakeCycle) {
    wakeCycle = (async () => {
      await Promise.all(nodeIds.map((nodeId) => wakeWithRetries(nodeId)));
      const deadline = Date.now() + (opts.wakeTimeoutMs ?? DEFAULT_WAKE_TIMEOUT_MS);
      const pollMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
      while (Date.now() < deadline) {
        if (hasCapacity()) return true;
        await sleep(pollMs);
      }
      return hasCapacity();
    })().finally(() => {
      wakeCycle = null;
    });
  }
  return wakeCycle;
}
