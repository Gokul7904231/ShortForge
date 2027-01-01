import { NextRequest, NextResponse } from "next/server";
import { UserRepository } from "@/lib/auth/user-repository";
import { PasswordResetRepository } from "@/lib/auth/password-reset-repository";
import { hashPassword } from "@/lib/auth/password-hasher";
import {
  forgotPasswordEmailSchema,
  generateOtp,
  getOtpTtlMs,
  hmacHash,
} from "@/lib/auth/reset-crypto";
import { BrevoEmailService } from "@/lib/auth/email/BrevoEmailService";
import { RateLimiter, AUTH_RATE_LIMITS } from "@/lib/auth/rate-limiter";
import { logAuthEvent } from "@/lib/auth/audit-logger";

const GENERIC_RESPONSE_BODY = {
  success: true,
  message: "If an account exists for that email, a verification code has been sent.",
};

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function genericOk(): NextResponse {
  return NextResponse.json(GENERIC_RESPONSE_BODY, { status: 200, headers: NO_STORE_HEADERS });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const parsedEmail = forgotPasswordEmailSchema.safeParse(body?.email);

    const ipAddress = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    const userAgent = request.headers.get("user-agent") || "Unknown";

    // Always return identical 200 for anti-enumeration
    if (!parsedEmail.success) {
      return genericOk();
    }

    const cleanEmail = parsedEmail.data;

    // 1. Rate limiting per IP (10/hr) and per email (3/hr)
    const ipRate = RateLimiter.check(
      `forgot_ip_${ipAddress}`,
      AUTH_RATE_LIMITS.FORGOT_PASSWORD_PER_IP.max,
      AUTH_RATE_LIMITS.FORGOT_PASSWORD_PER_IP.windowMs
    );
    const emailRate = RateLimiter.check(
      `forgot_email_${cleanEmail}`,
      AUTH_RATE_LIMITS.FORGOT_PASSWORD_PER_EMAIL.max,
      AUTH_RATE_LIMITS.FORGOT_PASSWORD_PER_EMAIL.windowMs
    );

    if (!ipRate.allowed || !emailRate.allowed) {
      return genericOk();
    }

    // 2. Query canonical user record
    const user = await UserRepository.findByNormalizedEmail(cleanEmail);

    if (user && user.status === "ACTIVE") {
      const otp = generateOtp();
      const otpHash = hmacHash("otp", user.id, otp);
      const ttlMs = getOtpTtlMs();
      const expiresAt = Date.now() + ttlMs;
      const expiresInMinutes = Math.round(ttlMs / 60000);

      // 3. Record challenge (invalidates prior challenges for this user)
      await PasswordResetRepository.createChallenge({
        userId: user.id,
        email: user.email,
        otpHash,
        expiresAt,
        maxAttempts: 5,
      });

      // 4. Send email via server-side transport; never fail response on SMTP error
      const delivered = await BrevoEmailService.sendPasswordResetOtp({
        to: user.email,
        otp,
        expiresInMinutes,
      });

      await logAuthEvent({
        eventType: "PASSWORD_RESET",
        uid: user.id,
        email: user.email,
        ipAddress,
        userAgent,
        details: { action: delivered ? "OTP_DISPATCHED" : "OTP_DELIVERY_FAILED" },
      });
    } else {
      // Equalize timing to mitigate enumeration
      await hashPassword("timing_mitigation_dummy_hash");
    }

    return genericOk();
  } catch (error: any) {
    console.error("[Auth API] Forgot password error:", error?.message || "unknown error");
    return genericOk();
  }
}
