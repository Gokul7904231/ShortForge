import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const execFileMock = vi.fn();

vi.mock("node:child_process", () => ({
  execFile: (...args: any[]) => execFileMock(...args),
}));

import { ensureWorkerCapacity, isWorkerWakeEnabled, WAKE_ATTEMPTS } from "../core/compute/instabox/workerWake";

function respondWith(results: Array<Error | null>) {
  let call = 0;
  execFileMock.mockImplementation((_file: string, _args: string[], _opts: any, cb: (err: Error | null) => void) => {
    cb(results[Math.min(call++, results.length - 1)]);
  });
}

describe("keyless InstaBox worker wake", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    execFileMock.mockReset();
    process.env.INSTABOX_WAKE_ENABLED = "true";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("does nothing when the fleet already has capacity", async () => {
    respondWith([null]);
    const ok = await ensureWorkerCapacity({ nodeIds: ["box5"], hasCapacity: () => true });
    expect(ok).toBe(true);
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("retries a sleeping worker at most twice and fails closed", async () => {
    respondWith([new Error("unreachable")]);
    const ok = await ensureWorkerCapacity({
      nodeIds: ["box5"],
      hasCapacity: () => false,
      wakeTimeoutMs: 30,
      pollIntervalMs: 10,
    });
    expect(ok).toBe(false);
    expect(execFileMock).toHaveBeenCalledTimes(WAKE_ATTEMPTS);
    expect(execFileMock.mock.calls[0][1]).toContain("box5");
  });

  it("succeeds when the worker wakes on the second attempt", async () => {
    respondWith([new Error("still booting"), null]);
    const ok = await ensureWorkerCapacity({
      nodeIds: ["box5"],
      hasCapacity: () => execFileMock.mock.calls.length >= 2,
      wakeTimeoutMs: 500,
      pollIntervalMs: 10,
    });
    expect(ok).toBe(true);
    expect(execFileMock).toHaveBeenCalledTimes(2);
  });

  it("shares one wake cycle between concurrent dispatches", async () => {
    respondWith([new Error("unreachable")]);
    const opts = {
      nodeIds: ["box5", "box6"],
      hasCapacity: () => false,
      wakeTimeoutMs: 20,
      pollIntervalMs: 10,
    };
    const [a, b] = await Promise.all([ensureWorkerCapacity(opts), ensureWorkerCapacity(opts)]);
    expect(a).toBe(false);
    expect(b).toBe(false);
    expect(execFileMock).toHaveBeenCalledTimes(2 * WAKE_ATTEMPTS);
  });

  it("can be disabled without touching SSH", async () => {
    process.env.INSTABOX_WAKE_ENABLED = "false";
    expect(isWorkerWakeEnabled()).toBe(false);
    const ok = await ensureWorkerCapacity({
      nodeIds: ["box5"],
      hasCapacity: () => false,
      wakeTimeoutMs: 20,
      pollIntervalMs: 10,
    });
    expect(ok).toBe(false);
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("stays off when no SSH identity is configured", () => {
    delete process.env.INSTABOX_WAKE_ENABLED;
    delete process.env.INSTABOX_WAKE_SSH_KEY;
    delete process.env.INSTABOX_WAKE_SSH_CONFIG;
    expect(isWorkerWakeEnabled()).toBe(false);
  });

  it("uses the explicit SSH key/config when the service user has no home config", async () => {
    process.env.INSTABOX_WAKE_SSH_KEY = "/data/home/.ssh/id_ed25519";
    process.env.INSTABOX_WAKE_SSH_CONFIG = "/data/home/.ssh/config";
    respondWith([null]);
    const ok = await ensureWorkerCapacity({
      nodeIds: ["box5"],
      hasCapacity: () => execFileMock.mock.calls.length >= 1,
      wakeTimeoutMs: 50,
      pollIntervalMs: 10,
    });
    expect(ok).toBe(true);
    const args = execFileMock.mock.calls[0][1] as string[];
    expect(args).toContain("/data/home/.ssh/id_ed25519");
    expect(args).toContain("/data/home/.ssh/config");
  });
});
