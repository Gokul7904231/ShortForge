/**
 * Compatibility wrapper around shared wake-client.ts.
 */

import { wakeMachine as wakeMachineClient } from "./wake-client";

export {
  wakeFleetCascade,
  probeOrchestratorHealth,
  resolveApiKeyForMachine,
  resolveMachineId,
  isBlockedInstaBoxNode,
  BLOCKED_INSTABOX_NODES,
  TARGET_WORKER_NODES,
  type WakeMachineResult,
  type WakeCascadeResult,
} from "./wake-client";

export interface WakeResult {
  ok: boolean;
  status?: number;
  state?: string;
  reason?: string;
  cooldownUntil?: string;
}

export async function wakeMachine(
  machineIdOrName: string,
  timeoutMs = 20_000,
): Promise<WakeResult> {
  const res = await wakeMachineClient(machineIdOrName, undefined, { timeoutMs });
  return {
    ok: res.ok,
    status: res.httpStatus,
    state: res.ok ? "running" : undefined,
    reason: res.reason,
  };
}
