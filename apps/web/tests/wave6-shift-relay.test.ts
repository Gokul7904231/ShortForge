import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PREWARM_COOLDOWN_MS,
  SHIFT_ROTATION_THRESHOLD_MS,
  SHORT_SCENE_SHARDS,
  canPrewarm,
  cohortSize,
  evaluateShiftRotation,
  isBlockedInstaBoxNode,
  resetPrewarmCooldowns,
  selectCohort,
  wakeFleetCascade,
  wakeMachine,
  type FleetNodeRecord,
} from "../lib/instabox/wake-client";

function node(
  nodeId: string,
  status: FleetNodeRecord["status"],
  lastAsleepAt?: string,
  awakeSince?: string,
): FleetNodeRecord {
  return { nodeId, status, lastAsleepAt, awakeSince };
}

describe("Wave 6 — Intent-Woken Shift-Relay invariants", () => {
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
    resetPrewarmCooldowns();
  });

  afterEach(() => {
    globalThis.fetch = prevFetch;
    process.env = { ...prevEnv };
    resetPrewarmCooldowns();
    vi.restoreAllMocks();
  });

  it("hard-blocks box9 at the lowest layer across every wake tier and cohort selection", async () => {
    expect(isBlockedInstaBoxNode("box9")).toBe(true);
    expect(isBlockedInstaBoxNode("instabox-box9")).toBe(true);
    expect(isBlockedInstaBoxNode("BOX9")).toBe(true);

    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    const direct = await wakeMachine("box9");
    expect(direct.ok).toBe(false);
    expect(direct.actionUsed).toBe("blocked");
    expect(fetchMock).not.toHaveBeenCalled();

    // Tier 2 must filter out a box9 peer URL and never call it.
    process.env.ORCHESTRATOR_URL = "https://box1.instabox.test";
    process.env.INSTABOX_PEER_URLS = "https://box9.instabox.test,https://box2.instabox.test";
    process.env.INSTABOX_PEER_WAKE_SECRET = "peer-secret-123";
    const tier2Fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("down", { status: 502 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    globalThis.fetch = tier2Fetch as any;
    const tier2 = await wakeFleetCascade({ targetWorkers: ["box9", "box2"] });
    expect(tier2Fetch.mock.calls.every((c) => !String(c[0]).includes("box9"))).toBe(true);
    expect(tier2.waking).not.toContain("box9");

    // Cohort waker and shift rotation must never select box9.
    const nodes: FleetNodeRecord[] = [
      node("box9", "ASLEEP", "2020-01-01T00:00:00.000Z"),
      node("box2", "ASLEEP", "2026-01-01T00:00:00.000Z"),
      node("box3", "ASLEEP", "2026-01-02T00:00:00.000Z"),
    ];
    const cohort = selectCohort(nodes, SHORT_SCENE_SHARDS, Date.parse("2026-12-23T00:00:00.000Z"));
    expect(cohort).not.toContain("box9");
    expect(cohort.sort()).toEqual(["box2", "box3"]);
  });

  it("falls back cleanly across all 3 tiers when box1 is unreachable", async () => {
    // Tier 1 unreachable -> Tier 2 peer relay -> Tier 3 direct when peers also fail.
    process.env.ORCHESTRATOR_URL = "https://box1.instabox.test";
    process.env.INSTABOX_PEER_URLS = "https://box2.instabox.test";
    process.env.INSTABOX_PEER_WAKE_SECRET = "peer-secret-123";
    delete process.env.INSTABOX_API_KEY;
    delete process.env.INSTABOX_ORCHESTRATOR_MACHINE;

    const fetchMock = vi
      .fn()
      // Tier 1 health probe fails
      .mockRejectedValueOnce(new Error("box1 unreachable"))
      // Tier 2 peer relay fails
      .mockRejectedValueOnce(new Error("peer unreachable"))
      // Tier 3 zero-key wake ping
      .mockResolvedValueOnce(new Response("waking", { status: 200 }));
    globalThis.fetch = fetchMock as any;

    const res = await wakeFleetCascade();
    expect(res.tier).toBe("vercel_direct");
    expect(res.waking).toEqual(["box1"]);
    expect(res.result?.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("wakes min(ceil(shards / 3), 6) freshest workers — 2 workers for 1 Short, not all 11", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    // 11 sleeping workers with staggered sleep timestamps (earlier = longer asleep = fresher rested).
    const nodes: FleetNodeRecord[] = [
      node("box2", "ASLEEP", "2026-12-20T00:00:00.000Z"),
      node("box3", "ASLEEP", "2026-12-19T00:00:00.000Z"),
      node("box4", "ASLEEP", "2026-12-18T00:00:00.000Z"),
      node("box5", "ASLEEP", "2026-12-17T00:00:00.000Z"),
      node("box6", "ASLEEP", "2026-12-16T00:00:00.000Z"),
      node("box7", "ASLEEP", "2026-12-15T00:00:00.000Z"),
      node("box8", "ASLEEP", "2026-12-14T00:00:00.000Z"),
      node("box10", "ASLEEP", "2026-12-13T00:00:00.000Z"),
      node("box11", "ASLEEP", "2026-12-12T00:00:00.000Z"),
      node("box12", "ASLEEP", "2026-12-11T00:00:00.000Z"),
      node("box13", "ASLEEP", "2026-12-10T00:00:00.000Z"),
    ];

    // Formula: min(ceil(shards / 3), 6).
    expect(cohortSize(1)).toBe(1);
    expect(cohortSize(SHORT_SCENE_SHARDS)).toBe(2); // 1 Short = 6 scene shards -> 2 workers
    expect(cohortSize(18)).toBe(6);
    expect(cohortSize(100)).toBe(6);

    // 1 Short wakes exactly 2 workers, the two longest asleep (box13, box12), never all 11.
    const shortCohort = selectCohort(nodes, SHORT_SCENE_SHARDS, now);
    expect(shortCohort).toHaveLength(2);
    expect(shortCohort).toEqual(["box13", "box12"]);

    // Burst scales up to the cap of 6.
    const burstCohort = selectCohort(nodes, 30, now);
    expect(burstCohort).toHaveLength(6);
    expect(burstCohort).not.toContain("box2");
  });

  it("7h 15m shift-rotation wakes a rested replacement and marks the aging node DRAINING", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    const awakeSince = new Date(now - SHIFT_ROTATION_THRESHOLD_MS - 60_000).toISOString(); // 7h16m awake
    const nodes: FleetNodeRecord[] = [
      node("box2", "AWAKE", undefined, awakeSince),
      node("box3", "ASLEEP", "2026-12-20T00:00:00.000Z"), // longest rested
      node("box4", "ASLEEP", "2026-12-22T00:00:00.000Z"),
      node("box5", "DRAINING"),
    ];

    const decision = evaluateShiftRotation(nodes, now);
    expect(decision.rotationDue).toBe(true);
    expect(decision.drain).toEqual(["box2"]);
    expect(decision.agingNode).toBe("box2");
    expect(decision.wake).toEqual(["box3"]); // freshest rested replacement
    expect(decision.replacementNode).toBe("box3");

    // Not yet at 7h 15m -> no rotation.
    const freshAwake = new Date(now - 60_000).toISOString();
    const noRotation = evaluateShiftRotation(
      [node("box2", "AWAKE", undefined, freshAwake), node("box3", "ASLEEP", "2026-12-20T00:00:00.000Z")],
      now,
    );
    expect(noRotation.rotationDue).toBe(false);
    expect(noRotation.drain).toEqual([]);
  });

  it("enforces a 45s per-cohort pre-warm cooldown", () => {
    const t0 = 1_000_000;
    expect(canPrewarm("quick-generate", t0)).toBe(true);
    expect(canPrewarm("quick-generate", t0 + PREWARM_COOLDOWN_MS - 1)).toBe(false);
    // A different cohort has its own independent cooldown.
    expect(canPrewarm("overseer-voice", t0 + 1000)).toBe(true);
    expect(canPrewarm("quick-generate", t0 + PREWARM_COOLDOWN_MS)).toBe(true);
  });
});
