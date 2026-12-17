import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { InstaBoxFleetRegistry } from "../core/compute/instabox/InstaBoxFleetRegistry";
import { RateLimiter } from "../../lib/auth/rate-limiter";
import { GET as dispatchGet } from "../../app/api/rendering/instabox/dispatch/route";

describe("SEC-02-kernel: Control plane static-secret hardening", () => {
  const originalEnv = { ...process.env };
  const VALID_SECRET = "control-plane-admin-secret-32chars";

  beforeEach(() => {
    RateLimiter._resetForTesting();
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("INSTABOX_") || key === "INTERNAL_API_SECRET_KEY") {
        delete process.env[key];
      }
    }
    process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET = VALID_SECRET;
    InstaBoxFleetRegistry.resetInstanceForTesting();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("rejects weak admin secrets shorter than 16 characters (fail-closed)", () => {
    process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET = "too-short-123";
    const registry = InstaBoxFleetRegistry.resetInstanceForTesting();
    expect(registry.authenticateControlPlaneAdmin("too-short-123")).toBe(false);
  });

  it("returns 401 on GET /api/rendering/instabox/dispatch without token", async () => {
    const req = new NextRequest("http://localhost:3000/api/rendering/instabox/dispatch", {
      method: "GET",
    });
    const res = await dispatchGet(req);
    expect(res.status).toBe(401);
  });

  it("enforces INSTABOX_CONTROL_PLANE_ALLOWED_IPS when configured", async () => {
    process.env.INSTABOX_CONTROL_PLANE_ALLOWED_IPS = "10.0.0.1,10.0.0.2";
    const req = new NextRequest("http://localhost:3000/api/rendering/instabox/dispatch", {
      method: "GET",
      headers: {
        authorization: `Bearer ${VALID_SECRET}`,
        "x-forwarded-for": "203.0.113.99",
      },
    });
    const res = await dispatchGet(req);
    expect(res.status).toBe(403);
  });

  it("rate-limits GET /api/rendering/instabox/dispatch against secret brute-forcing", async () => {
    let status = 0;
    for (let i = 0; i < 35; i++) {
      const req = new NextRequest("http://localhost:3000/api/rendering/instabox/dispatch", {
        method: "GET",
        headers: {
          "x-forwarded-for": "198.51.100.77",
        },
      });
      const res = await dispatchGet(req);
      status = res.status;
      if (status === 429) break;
    }
    expect(status).toBe(429);
  });
});
