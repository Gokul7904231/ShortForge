import { NextRequest, NextResponse } from "next/server";
import { UserRepository } from "@/lib/auth/user-repository";
import { PasswordResetRepository } from "@/lib/auth/password-reset-repository";
import { hashPassword } from "@/lib/auth/password-hasher";
import { hmacHash, passwordPolicySchema } from "@/lib/auth/reset-crypto";
import { buildLogoutCookieHeader } from "@/lib/auth/cookies";
import { adminAuth } from "@/lib/auth/firebase-admin";
import { RateLimiter, AUTH_RATE_LIMITS } from "@/lib/auth/rate-limiter";
import { logAuthEvent } from "@/lib/auth/audit-logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function badRequest(error: string, code: string): NextResponse {
  return NextResponse.json(
    { success: false, error, code },
    { status: 400, headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { challengeId, resetToken, newPassword, confirmPassword } = body || {};

    const ipAddress = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    const userAgent = request.headers.get("user-agent") || "Unknown";

    if (!resetToken || typeof resetToken !== "string") {
      return badRequest("Invalid or missing reset authorization.", "INVALID_TOKEN");
    }

    const parsedPassword = passwordPolicySchema.safeParse(newPassword);
    if (!parsedPassword.success) {
      return badRequest(
        parsedPassword.error.issues[0]?.message ||
          "Password does not meet security requirements.",
        "WEAK_PASSWORD"
      );
    }

    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      return badRequest("Passwords do not match.", "PASSWORD_MISMATCH");
    }

    // 1. IP rate limiting
    const ipRate = RateLimiter.check(
      `reset_pwd_ip_${ipAddress}`,
      AUTH_RATE_LIMITS.RESET_PASSWORD_PER_IP.max,
      AUTH_RATE_LIMITS.RESET_PASSWORD_PER_IP.windowMs
    );
    if (!ipRate.allowed) {
      return badRequest("Too many attempts. Please try again later.", "RATE_LIMITED");
    }

    // 2. Lookup challenge by challengeId (preferred) or token hash
    let challenge =
      challengeId && typeof challengeId === "string"
        ? await PasswordResetRepository.findById(challengeId)
        : null;

    if (!challenge) {
      // Fallback lookup is only used when challengeId wasn't provided by legacy callers
      return badRequest("Reset authorization is invalid or has already been used.", "INVALID_TOKEN");
    }

    const expectedHash = hmacHash("reset_grant", challenge.userId, resetToken);
    if (
      !challenge.resetTokenHash ||
      challenge.resetTokenHash !== expectedHash ||
      !challenge.resetTokenExpiresAt ||
      Date.now() > challenge.resetTokenExpiresAt
    ) {
      return badRequest("Reset authorization is invalid or has expired.", "INVALID_TOKEN");
    }

    // 3. Atomic single-use consumption
    const consumed = await PasswordResetRepository.consumeGrant(challenge.id);
    if (!consumed) {
      return badRequest("Reset authorization has already been used.", "TOKEN_CONSUMED");
    }

    // 4. Locate user record
    const user = await UserRepository.findById(challenge.userId);
    if (!user) {
      return badRequest("User account not found.", "USER_NOT_FOUND");
    }

    // 5. Update password in canonical auth store
    const { passwordHash, passwordSalt } = await hashPassword(parsedPassword.data);
    await UserRepository.update(user.id, { passwordHash, passwordSalt });

    // 6. Revoke Firebase refresh tokens when adminAuth is configured
    if (adminAuth) {
      try {
        await adminAuth.revokeRefreshTokens(user.id);
      } catch (err: any) {
        console.warn("[Auth API] revokeRefreshTokens warning:", err?.message || "unknown error");
      }
    }

    // 7. Invalidate all remaining challenges for this user
    await PasswordResetRepository.invalidateAllForUser(user.id);

    // 8. Append redacted audit log event
    await logAuthEvent({
      eventType: "PASSWORD_RESET",
      uid: user.id,
      email: user.email,
      ipAddress,
      userAgent,
      details: { action: "AUTH_PASSWORD_RESET_COMPLETED" },
    });

    const response = NextResponse.json(
      {
        success: true,
        message: "Password reset successful. Please sign in with your new password.",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
    response.headers.append("Set-Cookie", buildLogoutCookieHeader());
    return response;
  } catch (error: any) {
    console.error("[Auth API] Reset password error:", error?.message || "unknown error");
    return NextResponse.json(
      { success: false, error: "Password reset failed. Please try again later.", code: "INTERNAL_ERROR" },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
