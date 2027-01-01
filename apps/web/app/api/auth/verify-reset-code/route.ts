import { NextRequest, NextResponse } from "next/server";
import { PasswordResetRepository } from "@/lib/auth/password-reset-repository";
import {
  generateResetToken,
  getGrantTtlMs,
  hmacHash,
  timingSafeEqualHex,
  verifyResetCodeSchema,
} from "@/lib/auth/reset-crypto";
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
    const rawOtp = typeof body?.otp === "string" ? body.otp : body?.code;
    const parsed = verifyResetCodeSchema.safeParse({
      email: body?.email,
      otp: rawOtp,
    });

    const ipAddress = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    const userAgent = request.headers.get("user-agent") || "Unknown";

    if (!parsed.success) {
      return badRequest("Email and 6-digit verification code are required.", "INVALID_INPUT");
    }

    const { email: cleanEmail, otp } = parsed.data;

    // 1. IP-level rate limiting
    const ipRate = RateLimiter.check(
      `verify_otp_ip_${ipAddress}`,
      AUTH_RATE_LIMITS.VERIFY_OTP_PER_IP.max,
      AUTH_RATE_LIMITS.VERIFY_OTP_PER_IP.windowMs
    );
    if (!ipRate.allowed) {
      return badRequest("The verification code is invalid or has expired.", "INVALID_CODE");
    }

    // 2. Query active reset challenge
    const challenge = await PasswordResetRepository.findActiveByNormalizedEmail(cleanEmail);
    if (!challenge || challenge.consumedAt || Date.now() > challenge.expiresAt) {
      return badRequest("The verification code is invalid or has expired.", "INVALID_CODE");
    }

    // 3. Enforce max attempts lockout
    const maxAttempts = challenge.maxAttempts || 5;
    if (challenge.attempts >= maxAttempts) {
      await PasswordResetRepository.invalidateAllForUser(challenge.userId);
      return badRequest("Too many incorrect attempts. Please request a new code.", "MAX_ATTEMPTS_EXCEEDED");
    }

    // 4. Constant-time HMAC comparison
    const expectedHash = hmacHash("otp", challenge.userId, otp);
    const isOtpValid = timingSafeEqualHex(challenge.otpHash, expectedHash);

    if (!isOtpValid) {
      const updated = await PasswordResetRepository.incrementAttempts(challenge.id);
      if (updated && updated.attempts >= maxAttempts) {
        await PasswordResetRepository.invalidateAllForUser(challenge.userId);
      }

      await logAuthEvent({
        eventType: "PASSWORD_RESET",
        email: cleanEmail,
        ipAddress,
        userAgent,
        details: { action: "OTP_VERIFY_FAILED" },
      });

      return badRequest("Incorrect verification code. Please check and try again.", "INVALID_CODE");
    }

    // 5. Issue single-use 32-byte reset authorization grant
    const resetToken = generateResetToken();
    const resetTokenHash = hmacHash("reset_grant", challenge.userId, resetToken);
    const resetTokenExpiresAt = Date.now() + getGrantTtlMs();

    await PasswordResetRepository.markConsumedWithResetToken(
      challenge.id,
      resetTokenHash,
      resetTokenExpiresAt
    );

    await logAuthEvent({
      eventType: "PASSWORD_RESET",
      uid: challenge.userId,
      email: cleanEmail,
      ipAddress,
      userAgent,
      details: { action: "OTP_VERIFY_SUCCESS" },
    });

    return NextResponse.json(
      {
        success: true,
        challengeId: challenge.id,
        resetToken,
        message: "Code verified successfully.",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error: any) {
    console.error("[Auth API] Verify reset code error:", error?.message || "unknown error");
    return NextResponse.json(
      { success: false, error: "Verification failed. Please try again later.", code: "INTERNAL_ERROR" },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
