import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isBlockedInstaBoxNode,
  wakeFleetCascade,
  wakeMachine,
} from "../lib/instabox/wake-client";

describe("InstaBox 2-Tier Wake Client", () => {
  const prevEnv = { ...process.env };
  const prevFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.INSTABOX_API_KEY = "default-org-key";
    process.env.INSTABOX_ORCHESTRATOR_MACHINE = "m_box1_test";
    process.env.ORCHESTRATOR_URL = "https://box1.instabox.test";
    delete process.env.INSTABOX_MACHINE_KEYS;
    delete process.env.INSTABOX_MACHINE_MAP_JSON;
    delete process.env.INSTABOX_PEER_URLS;
    delete process.env.INSTABOX_PEER_WAKE_SECRET;
  });

  afterEach(() => {
    globalThis.fetch = prevFetch;
    process.env = { ...prevEnv };
    vi.restoreAllMocks();
  });

  it("stops immediately on /wake 202 without calling /resume or /start", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ state: "running" }), { status: 202 }),
    );
    globalThis.fetch = fetchMock as any;

    const res = await wakeMachine("m_box1_test");
    expect(res.ok).toBe(true);
    expect(res.actionUsed).toBe("wake");
    expect(res.httpStatus).toBe(202);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/v1/machines/m_box1_test/wake");
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["X-API-Key"]).toBe("default-org-key");
    expect(headers["Idempotency-Key"]).toBeTruthy();
  });

  it("falls through /wake -> /resume -> /start on paused/stopped HTTP 409/422", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "paused" }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "stopped" }), { status: 422 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ state: "running" }), { status: 200 }));
    globalThis.fetch = fetchMock as any;

    const res = await wakeMachine("m_box2_test");
    expect(res.ok).toBe(true);
    expect(res.actionUsed).toBe("start");
    expect(res.httpStatus).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/wake");
    expect(String(fetchMock.mock.calls[1][0])).toContain("/resume");
    expect(String(fetchMock.mock.calls[2][0])).toContain("/start");
  });

  it("overrides default INSTABOX_API_KEY using INSTABOX_MACHINE_KEYS", async () => {
    process.env.INSTABOX_MACHINE_KEYS = JSON.stringify({
      box4: "org2-box4-key",
      m_box4: "org2-box4-key",
    });
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 202 }));
    globalThis.fetch = fetchMock as any;

    const res = await wakeMachine("m_box4", undefined, { nodeId: "box4" });
    expect(res.ok).toBe(true);
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["X-API-Key"]).toBe("org2-box4-key");
  });

  it("unconditionally rejects box9 and never issues a fetch", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    expect(isBlockedInstaBoxNode("box9")).toBe(true);
    expect(isBlockedInstaBoxNode("instabox-box9")).toBe(true);
    const r1 = await wakeMachine("box9");
    const r2 = await wakeMachine("instabox-box9");
    expect(r1.ok).toBe(false);
    expect(r1.actionUsed).toBe("blocked");
    expect(r2.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("wakeFleetCascade executes Tier 1 -> Tier 2 -> Tier 3 in order", async () => {
    // Tier 1: box1 awake
    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response("ok", { status: 200 })) as any;
    const t1 = await wakeFleetCascade();
    expect(t1.tier).toBe("box1_awake");
    expect(t1.waking).toEqual([]);

    // Tier 2: box1 asleep (502), peer wakes box1
    process.env.INSTABOX_PEER_URLS = "https://box9.instabox.test,https://box2.instabox.test";
    process.env.INSTABOX_PEER_WAKE_SECRET = "peer-secret-123";
    const t2Fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    globalThis.fetch = t2Fetch as any;

    const t2 = await wakeFleetCascade();
    expect(t2.tier).toBe("peer_wake");
    expect(t2.peerNode).toBe("https://box2.instabox.test");
    expect(t2.waking).toContain("box1");
    // box9 peer URL was filtered out and never called
    expect(t2Fetch.mock.calls.every((c) => !String(c[0]).includes("box9"))).toBe(true);

    // Tier 3 (Zero-API-Key): box1 asleep + peers unreachable, no INSTABOX_API_KEY -> public URL wake-ping
    delete process.env.INSTABOX_API_KEY;
    delete process.env.INSTABOX_ORCHESTRATOR_MACHINE;
    const t3ZeroKeyFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockRejectedValueOnce(new Error("peer down"))
      .mockResolvedValueOnce(new Response("waking", { status: 200 }));
    globalThis.fetch = t3ZeroKeyFetch as any;

    const t3Zero = await wakeFleetCascade();
    expect(t3Zero.tier).toBe("vercel_direct");
    expect(t3Zero.waking).toEqual(["box1"]);
    expect(t3Zero.result?.ok).toBe(true);
    expect(String(t3ZeroKeyFetch.mock.calls[2][0])).toBe("https://box1.instabox.test/api/health");

    // Tier 3 (Optional REST fallback when machine ID + API key are set)
    process.env.INSTABOX_API_KEY = "default-org-key";
    process.env.INSTABOX_ORCHESTRATOR_MACHINE = "m_box1_test";
    const t3Fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockRejectedValueOnce(new Error("peer down"))
      .mockResolvedValueOnce(new Response("waking", { status: 502 }))
      .mockResolvedValueOnce(new Response("{}", { status: 202 }));
    globalThis.fetch = t3Fetch as any;

    const t3 = await wakeFleetCascade();
    expect(t3.tier).toBe("vercel_direct");
    expect(t3.waking).toEqual(["box1"]);
    expect(t3.result?.ok).toBe(true);
    expect(String(t3Fetch.mock.calls[3][0])).toContain("/v1/machines/m_box1_test/wake");
  });
});
