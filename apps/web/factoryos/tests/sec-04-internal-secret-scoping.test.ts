import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { verifySession, verifyRole, ForbiddenError } from "../../lib/auth/auth";
import { middleware } from "../../middleware";

describe("SEC-04: Internal API secret key scoping and constant-time validation", () => {
  const originalKey = process.env.INTERNAL_API_SECRET_KEY;

  beforeEach(() => {
    process.env.INTERNAL_API_SECRET_KEY = "sec04_test_internal_secret_key_2026";
  });

  afterEach(() => {
    if (originalKey !== undefined) {
      process.env.INTERNAL_API_SECRET_KEY = originalKey;
    } else {
      delete process.env.INTERNAL_API_SECRET_KEY;
    }
  });

  it("never grants OWNER role to INTERNAL_API_SECRET_KEY callers and blocks OWNER-only operations", async () => {
    const req = new NextRequest("http://localhost:3000/api/jobs", {
      headers: {
        authorization: "Bearer sec04_test_internal_secret_key_2026",
      },
    });

    const { user, isSecretKey } = await verifySession(req);
    expect(isSecretKey).toBe(true);
    expect(user.role).not.toBe("OWNER");
    expect(user.role).toBe("ADMIN");
    expect(() => verifyRole(user, "OWNER")).toThrow(ForbiddenError);
  });

  it("rejects INTERNAL_API_SECRET_KEY passed via URL query string in middleware", () => {
    const req = new NextRequest(
      "http://localhost:3000/api/jobs?key=sec04_test_internal_secret_key_2026"
    );
    const res = middleware(req);
    expect(res.status).toBe(401);
  });
});
