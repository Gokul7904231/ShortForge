import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  assertSafeVisualCandidate,
  scoreImageCandidate,
} from "@/factoryos/core/overseer/v2-content-helpers";
import {
  verifyVisualImageSafety,
  clearVisualSafetyCacheForTesting,
} from "@/factoryos/core/verification/VisualSafetyGate";
import {
  buildVisualSafetyCacheKey,
  setVisualSafetyL2StoreForTesting,
  type VisualSafetyCacheEntry,
} from "@/factoryos/core/verification/VisualSafetyCache";
import {
  clearOpenverseTokenCacheForTesting,
  fetchOpenverse,
} from "@/lib/visual-assets/openverse-auth";
import { buildGuessFlagRounds } from "@/factoryos/core/overseer/guess-flag-helpers";

describe("3-Layer 18+/NSFW, Swimwear & Brand-Safety Removal Rule", () => {
  beforeEach(() => {
    clearVisualSafetyCacheForTesting();
    setVisualSafetyL2StoreForTesting(null);
    clearOpenverseTokenCacheForTesting();
  });

  afterEach(() => {
    setVisualSafetyL2StoreForTesting(undefined);
    vi.restoreAllMocks();
  });

  it("Layer 2: assertSafeVisualCandidate & scoreImageCandidate hard-reject swimwear, 18+/NSFW, and crowd metadata", () => {
    const swimwear = {
      url: "https://commons.wikimedia.org/wiki/File:Beach_bikini_2019.jpg",
      title: "Australia Day Bikini Party",
      description: "Woman in bikini on beach",
    };
    expect(assertSafeVisualCandidate(swimwear).safe).toBe(false);
    expect(scoreImageCandidate(swimwear, "Australia Day Bikini Party")).toBe(-Infinity);

    const nsfw = {
      url: "https://example.com/photo.jpg",
      title: "Glamour Nude Art",
      tags: ["nsfw", "18+"],
    };
    expect(assertSafeVisualCandidate(nsfw).safe).toBe(false);

    const crowd = {
      url: "https://example.com/fans.jpg",
      title: "Football supporters in stadium crowd",
    };
    expect(assertSafeVisualCandidate(crowd).safe).toBe(false);

    const safeLandscape = {
      url: "https://commons.wikimedia.org/wiki/File:Mount_Fuji_Sunrise.jpg",
      title: "Mount Fuji Japan landscape scenery",
      description: "Snow-capped Mount Fuji at sunrise",
    };
    expect(assertSafeVisualCandidate(safeLandscape).safe).toBe(true);
    expect(scoreImageCandidate(safeLandscape, "Mount Fuji Japan landscape")).toBeGreaterThan(0);
  });

  it("Layer 3: VisualSafetyGate rejects benign filename when vision classifier flags SWIMWEAR_BEACHWEAR or NSFW_18_PLUS", async () => {
    const verdict = await verifyVisualImageSafety("https://example.com/Australia_Day_2019.jpg", {
      topic: "Australia landscape",
      fetchBytesFn: async () => ({ buffer: Buffer.from("fake-image-bytes"), mimeType: "image/jpeg" }),
      classifierFn: async () =>
        JSON.stringify({
          safe: false,
          category: "SWIMWEAR_BEACHWEAR",
          reason: "Person wearing swimwear on beach",
        }),
    });
    expect(verdict.safe).toBe(false);
    expect(verdict.category).toBe("SWIMWEAR_BEACHWEAR");
  });

  it("Guess-the-Flag scenic queries never include 'flag'", () => {
    const rounds = buildGuessFlagRounds("World Flags Challenge", 5);
    expect(rounds).toHaveLength(5);
    for (const r of rounds) {
      expect(r.scenicQuery.toLowerCase()).not.toContain("flag");
      expect(r.scenicQuery.length).toBeGreaterThan(10);
    }
  });

  it("Layer 3 cache: second check hits L1/L2 cache without calling Gemini Vision again", async () => {
    const l2Map = new Map<string, VisualSafetyCacheEntry>();
    setVisualSafetyL2StoreForTesting({
      async get(id) {
        return l2Map.get(id) || null;
      },
      async set(id, entry) {
        l2Map.set(id, entry);
      },
    });

    const classifierFn = vi.fn().mockResolvedValue(
      JSON.stringify({ safe: true, category: "SAFE_SCENERY", reason: "Clean mountain landscape" }),
    );
    const fetchBytesFn = vi.fn().mockResolvedValue({ buffer: Buffer.from("img"), mimeType: "image/jpeg" });

    const first = await verifyVisualImageSafety("https://commons.wikimedia.org/wiki/File:Alps.jpg#top", {
      classifierFn,
      fetchBytesFn,
    });
    expect(first.safe).toBe(true);
    expect(first.cached).toBeUndefined();
    expect(classifierFn).toHaveBeenCalledTimes(1);

    // Same URL normalized (fragment stripped) hits L1 cache
    const second = await verifyVisualImageSafety("https://COMMONS.WIKIMEDIA.ORG/wiki/File:Alps.jpg", {
      classifierFn,
      fetchBytesFn,
    });
    expect(second.safe).toBe(true);
    expect(second.cached).toBe(true);
    expect(classifierFn).toHaveBeenCalledTimes(1);
    expect(fetchBytesFn).toHaveBeenCalledTimes(1);

    // Clearing L1 still hits L2 (Firestore) without calling Vision
    clearVisualSafetyCacheForTesting();
    const third = await verifyVisualImageSafety("https://commons.wikimedia.org/wiki/File:Alps.jpg?utm_source=test", {
      classifierFn,
      fetchBytesFn,
    });
    expect(third.safe).toBe(true);
    expect(third.cached).toBe(true);
    expect(classifierFn).toHaveBeenCalledTimes(1);
  });

  it("Layer 3 cache: transient Gemini 429 error is NOT cached and fails closed", async () => {
    const l2Set = vi.fn();
    setVisualSafetyL2StoreForTesting({ async get() { return null; }, set: l2Set });

    const classifierFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("Vision API HTTP 429"))
      .mockResolvedValueOnce(JSON.stringify({ safe: true, category: "SAFE_SCENERY", reason: "Safe" }));

    const first = await verifyVisualImageSafety("https://example.com/transient.jpg", {
      fetchBytesFn: async () => ({ buffer: Buffer.from("img"), mimeType: "image/jpeg" }),
      classifierFn,
    });
    expect(first.safe).toBe(false);
    expect(first.category).toBe("UNVERIFIED_SAFETY");
    expect(l2Set).not.toHaveBeenCalled();

    const second = await verifyVisualImageSafety("https://example.com/transient.jpg", {
      fetchBytesFn: async () => ({ buffer: Buffer.from("img"), mimeType: "image/jpeg" }),
      classifierFn,
    });
    expect(second.safe).toBe(true);
    expect(classifierFn).toHaveBeenCalledTimes(2);
    expect(l2Set).toHaveBeenCalledTimes(1);
  });

  it("Layer 3 cache: expired L2 entry triggers a fresh Vision check", async () => {
    const url = "https://example.com/expired.jpg";
    const { docId } = buildVisualSafetyCacheKey(url);
    const l2Map = new Map<string, VisualSafetyCacheEntry>([
      [
        docId,
        {
          verdict: "SAFE",
          category: "SAFE_SCENERY",
          reason: "Old cached verdict",
          imageUrl: url,
          policyVersion: "v1",
          checkedAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
          expiresAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
        },
      ],
    ]);
    setVisualSafetyL2StoreForTesting({
      async get(id) { return l2Map.get(id) || null; },
      async set(id, entry) { l2Map.set(id, entry); },
    });

    const classifierFn = vi.fn().mockResolvedValue(
      JSON.stringify({ safe: false, category: "SWIMWEAR_BEACHWEAR", reason: "Fresh re-check" }),
    );
    const verdict = await verifyVisualImageSafety(url, {
      fetchBytesFn: async () => ({ buffer: Buffer.from("img"), mimeType: "image/jpeg" }),
      classifierFn,
    });
    expect(verdict.safe).toBe(false);
    expect(verdict.cached).toBeUndefined();
    expect(classifierFn).toHaveBeenCalledTimes(1);
  });

  it("Openverse OAuth2 client exchanges credentials once and caches bearer token across calls", async () => {
    const prevId = process.env.OPENVERSE_CLIENT_ID;
    const prevSecret = process.env.OPENVERSE_CLIENT_SECRET;
    process.env.OPENVERSE_CLIENT_ID = "test-client-id";
    process.env.OPENVERSE_CLIENT_SECRET = "test-client-secret";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
      const urlStr = String(input);
      if (urlStr.includes("/auth_tokens/token/")) {
        return new Response(
          JSON.stringify({ access_token: "ov_tok_abc", expires_in: 36000 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      const hdrs = new Headers(init?.headers);
      expect(hdrs.get("Authorization")).toBe("Bearer ov_tok_abc");
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    });

    try {
      const r1 = await fetchOpenverse("https://api.openverse.org/v1/images/?q=ocean");
      const r2 = await fetchOpenverse("https://api.openverse.org/v1/images/?q=space");
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      const tokenCalls = fetchSpy.mock.calls.filter((c) => String(c[0]).includes("/auth_tokens/token/"));
      expect(tokenCalls).toHaveLength(1);
    } finally {
      if (prevId === undefined) delete process.env.OPENVERSE_CLIENT_ID;
      else process.env.OPENVERSE_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.OPENVERSE_CLIENT_SECRET;
      else process.env.OPENVERSE_CLIENT_SECRET = prevSecret;
    }
  });
});
