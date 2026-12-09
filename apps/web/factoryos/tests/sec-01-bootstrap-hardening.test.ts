import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

describe("SEC-01: No hardcoded bootstrap owner email or password fallbacks", () => {
  const originalBootstrapEmail = process.env.BOOTSTRAP_OWNER_EMAIL;
  const originalBootstrapPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;

  beforeEach(() => {
    vi.resetModules();
    delete process.env.BOOTSTRAP_OWNER_EMAIL;
    delete process.env.BOOTSTRAP_ADMIN_PASSWORD;
  });

  afterEach(() => {
    if (originalBootstrapEmail !== undefined) {
      process.env.BOOTSTRAP_OWNER_EMAIL = originalBootstrapEmail;
    } else {
      delete process.env.BOOTSTRAP_OWNER_EMAIL;
    }
    if (originalBootstrapPassword !== undefined) {
      process.env.BOOTSTRAP_ADMIN_PASSWORD = originalBootstrapPassword;
    } else {
      delete process.env.BOOTSTRAP_ADMIN_PASSWORD;
    }
  });

  it("defaults ALLOWED_BOOTSTRAP_OWNER_EMAIL and BOOTSTRAP_ADMIN_PASSWORD to empty strings when env vars are unset", async () => {
    const constants = await import("../../lib/auth/constants");
    expect(constants.ALLOWED_BOOTSTRAP_OWNER_EMAIL).toBe("");
    expect(constants.BOOTSTRAP_ADMIN_PASSWORD).toBe("");
  });

  it("does not elevate legacy hardcoded email to OWNER via verifySession when BOOTSTRAP_OWNER_EMAIL is unset", async () => {
    vi.doMock("../../lib/auth/firebase-admin", () => ({
      verifySessionCookieServer: vi.fn(async () => ({
        uid: "uid_arbitrary_user",
        email: "gokul32499@gmail.com",
        sessionRole: "ADMIN",
      })),
      getAdminByUid: vi.fn(async () => null),
    }));
    vi.doMock("../../lib/auth/user-repository", () => ({
      UserRepository: {
        findById: vi.fn(async () => ({
          id: "uid_arbitrary_user",
          email: "gokul32499@gmail.com",
          normalizedEmail: "gokul32499@gmail.com",
          role: "USER",
          status: "ACTIVE",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        })),
        findByNormalizedEmail: vi.fn(async () => null),
      },
    }));

    const { verifySession } = await import("../../lib/auth/auth");
    const req = new NextRequest("http://localhost:3000/api/jobs", {
      headers: { cookie: "__session=mock_cookie" },
    });

    const { user } = await verifySession(req);
    expect(user.role).toBe("USER");
  });
});
