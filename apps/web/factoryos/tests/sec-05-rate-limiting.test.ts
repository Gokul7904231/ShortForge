import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { RateLimiter } from "../../lib/auth/rate-limiter";
import { POST as dispatchPost } from "../../app/api/rendering/instabox/dispatch/route";
import { POST as settingsPost } from "../../app/api/settings/api/route";

describe("SEC-05: Rate limiting on mutating dispatch and settings endpoints", () => {
  beforeEach(() => {
    RateLimiter._resetForTesting();
  });

  it("returns 429 with Retry-After header when POST /api/rendering/instabox/dispatch exceeds rate limit", async () => {
    let lastStatus = 0;
    let retryAfter: string | null = null;

    for (let i = 0; i < 35; i++) {
      const req = new NextRequest("http://localhost:3000/api/rendering/instabox/dispatch", {
        method: "POST",
        headers: {
          "x-forwarded-for": "198.51.100.42",
          "content-type": "application/json",
        },
        body: JSON.stringify({}),
      });
      const res = await dispatchPost(req);
      lastStatus = res.status;
      retryAfter = res.headers.get("Retry-After");
      if (lastStatus === 429) break;
    }

    expect(lastStatus).toBe(429);
    expect(Number(retryAfter)).toBeGreaterThan(0);
  });

  it("returns 429 with Retry-After header when POST /api/settings/api exceeds rate limit", async () => {
    let lastStatus = 0;
    let retryAfter: string | null = null;

    for (let i = 0; i < 25; i++) {
      const req = new NextRequest("http://localhost:3000/api/settings/api", {
        method: "POST",
        headers: {
          "x-forwarded-for": "198.51.100.43",
          "content-type": "application/json",
        },
        body: JSON.stringify({}),
      });
      const res = await settingsPost(req);
      lastStatus = res.status;
      retryAfter = res.headers.get("Retry-After");
      if (lastStatus === 429) break;
    }

    expect(lastStatus).toBe(429);
    expect(Number(retryAfter)).toBeGreaterThan(0);
  });
});
