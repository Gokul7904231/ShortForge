import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { render } from "@react-email/render";
import {
  generateOtp,
  generateResetToken,
  hmacHash,
  timingSafeEqualHex,
  passwordPolicySchema,
  getResetPepper,
} from "@/lib/auth/reset-crypto";
import { PasswordResetEmail } from "@/emails/PasswordResetEmail";
import { sendTransactionalEmail, setMailTransporterForTesting } from "@/lib/mail/transporter";
import { UserRepository } from "@/lib/auth/user-repository";
import { PasswordResetRepository } from "@/lib/auth/password-reset-repository";
import { RateLimiter } from "@/lib/auth/rate-limiter";
import { POST as forgotPassword } from "@/app/api/auth/forgot-password/route";
import { POST as verifyResetCode } from "@/app/api/auth/verify-reset-code/route";
import { POST as resetPassword } from "@/app/api/auth/reset-password/route";

const TEST_PEPPER = "a".repeat(64);

function makeReq(url: string, body: unknown, ip = "10.0.0.1"): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
      "user-agent": "vitest",
    },
    body: JSON.stringify(body),
  });
}

describe("Forgot-Password OTP Hardening", () => {
  let sentEmails: Array<{ to: string; subject: string; html: string; text?: string }> = [];

  beforeEach(() => {
    process.env.PASSWORD_RESET_TOKEN_PEPPER = TEST_PEPPER;
    sentEmails = [];
    UserRepository._resetForTesting();
    PasswordResetRepository._resetForTesting();
    (RateLimiter as any)._resetForTesting?.();
    setMailTransporterForTesting({
      sendMail: async (opts) => {
        sentEmails.push({
          to: opts.to,
          subject: opts.subject,
          html: opts.html,
          text: opts.text,
        });
        return { messageId: "test-msg-id" };
      },
    });
  });

  it("crypto helpers generate valid OTP/tokens, compare in constant time, and fail closed without pepper", () => {
    const otp = generateOtp();
    expect(otp).toMatch(/^\d{6}$/);

    const tok = generateResetToken();
    expect(tok.length).toBeGreaterThanOrEqual(40);

    const h1 = hmacHash("otp", "u1", "123456");
    const h2 = hmacHash("otp", "u1", "123456");
    const h3 = hmacHash("otp", "u2", "123456");
    expect(timingSafeEqualHex(h1, h2)).toBe(true);
    expect(timingSafeEqualHex(h1, h3)).toBe(false);

    delete process.env.PASSWORD_RESET_TOKEN_PEPPER;
    expect(() => getResetPepper()).toThrow(/PASSWORD_RESET_TOKEN_PEPPER/);
    process.env.PASSWORD_RESET_TOKEN_PEPPER = TEST_PEPPER;
  });

  it("sends via Resend HTTPS API on port 443 when SMTP_HOST is smtp.resend.com", async () => {
    const prev = {
      SMTP_HOST: process.env.SMTP_HOST,
      SMTP_PASS: process.env.SMTP_PASS,
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      MAIL_FROM: process.env.MAIL_FROM,
      MAIL_REPLY_TO: process.env.MAIL_REPLY_TO,
    };
    process.env.SMTP_HOST = "smtp.resend.com";
    process.env.SMTP_PASS = "re_test_key";
    delete process.env.RESEND_API_KEY;
    process.env.MAIL_FROM = '"ShortForge" <noreply@auth.gokul.software>';
    delete process.env.MAIL_REPLY_TO;
    setMailTransporterForTesting(null);
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ id: "email_123" }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const ok = await sendTransactionalEmail("user@example.com", "Reset code", "<p>482910</p>", "482910");
      expect(ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://api.resend.com/emails");
      expect(init?.method).toBe("POST");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer re_test_key");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        from: '"ShortForge" <noreply@auth.gokul.software>',
        to: "user@example.com",
        subject: "Reset code",
        html: "<p>482910</p>",
        text: "482910",
      });
    } finally {
      vi.unstubAllGlobals();
      setMailTransporterForTesting(null);
      for (const [key, value] of Object.entries(prev)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("email template renders HTML and plain text with OTP and zero tracking pixels", async () => {
    const el = PasswordResetEmail({ otp: "482910", expiresInMinutes: 15 });
    const html = await render(el);
    const text = await render(el, { plainText: true });
    expect(html).toContain("482910");
    expect(html.replace(/<!--.*?-->/g, "")).toContain("15 minutes");
    expect(html.toLowerCase()).not.toContain("<img");
    expect(text).toContain("482910");
    expect(text).toContain("15 minutes");
  });

  it("enforces anti-enumeration across existing, missing, disabled, invalid, and SMTP failure", async () => {
    const active = await UserRepository.create({
      email: "active@example.com",
      passwordHash: "h",
      passwordSalt: "s",
      status: "ACTIVE",
    });
    await UserRepository.create({
      email: "disabled@example.com",
      passwordHash: "h",
      passwordSalt: "s",
      status: "DISABLED",
    });

    const r1 = await forgotPassword(
      makeReq("http://localhost/api/auth/forgot-password", { email: active.email }, "10.1.0.1")
    );
    const r2 = await forgotPassword(
      makeReq("http://localhost/api/auth/forgot-password", { email: "nope@example.com" }, "10.1.0.2")
    );
    const r3 = await forgotPassword(
      makeReq("http://localhost/api/auth/forgot-password", { email: "disabled@example.com" }, "10.1.0.3")
    );
    const r4 = await forgotPassword(
      makeReq("http://localhost/api/auth/forgot-password", { email: "not-an-email" }, "10.1.0.4")
    );

    setMailTransporterForTesting({
      sendMail: async () => {
        throw new Error("SMTP down");
      },
    });
    const r5 = await forgotPassword(
      makeReq("http://localhost/api/auth/forgot-password", { email: active.email }, "10.1.0.5")
    );

    const bodies = await Promise.all([r1, r2, r3, r4, r5].map((r) => r.json()));
    for (const r of [r1, r2, r3, r4, r5]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("Cache-Control")).toBe("no-store");
    }
    for (const b of bodies) {
      expect(b).toEqual(bodies[0]);
    }
  });

  it("locks out challenge after 5 failed OTP attempts and rejects the real OTP on attempt 6", async () => {
    const user = await UserRepository.create({
      email: "lockout@example.com",
      passwordHash: "h",
      passwordSalt: "s",
      status: "ACTIVE",
    });
    const realOtp = "654321";
    await PasswordResetRepository.createChallenge({
      userId: user.id,
      email: user.email,
      otpHash: hmacHash("otp", user.id, realOtp),
      expiresAt: Date.now() + 15 * 60 * 1000,
      maxAttempts: 5,
    });

    for (let i = 0; i < 5; i++) {
      const res = await verifyResetCode(
        makeReq("http://localhost/api/auth/verify-reset-code", {
          email: user.email,
          otp: "000000",
        }, `10.2.0.${i}`)
      );
      expect(res.status).toBe(400);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }

    const sixth = await verifyResetCode(
      makeReq("http://localhost/api/auth/verify-reset-code", {
        email: user.email,
        otp: realOtp,
      }, "10.2.0.9")
    );
    expect(sixth.status).toBe(400);
  });

  it("completes end-to-end reset, rejects weak passwords, blocks grant replay, and clears cookie", async () => {
    expect(passwordPolicySchema.safeParse("short1A").success).toBe(false);
    expect(passwordPolicySchema.safeParse("alllowercase123").success).toBe(false);
    expect(passwordPolicySchema.safeParse("ALLUPPERCASE123").success).toBe(false);
    expect(passwordPolicySchema.safeParse("NoDigitsHereAtAll").success).toBe(false);
    expect(passwordPolicySchema.safeParse("StrongPass123!").success).toBe(true);

    const user = await UserRepository.create({
      email: "e2e@example.com",
      passwordHash: "old_hash",
      passwordSalt: "old_salt",
      status: "ACTIVE",
    });

    const realOtp = "112233";
    await PasswordResetRepository.createChallenge({
      userId: user.id,
      email: user.email,
      otpHash: hmacHash("otp", user.id, realOtp),
      expiresAt: Date.now() + 15 * 60 * 1000,
      maxAttempts: 5,
    });

    const verifyRes = await verifyResetCode(
      makeReq("http://localhost/api/auth/verify-reset-code", {
        email: user.email,
        otp: realOtp,
      }, "10.3.0.1")
    );
    expect(verifyRes.status).toBe(200);
    const { challengeId, resetToken } = await verifyRes.json();
    expect(challengeId).toBeTruthy();
    expect(resetToken).toBeTruthy();

    // Weak password rejected
    const weakRes = await resetPassword(
      makeReq("http://localhost/api/auth/reset-password", {
        challengeId,
        resetToken,
        newPassword: "weak",
      }, "10.3.0.2")
    );
    expect(weakRes.status).toBe(400);

    // Valid reset succeeds
    const okRes = await resetPassword(
      makeReq("http://localhost/api/auth/reset-password", {
        challengeId,
        resetToken,
        newPassword: "StrongNewPassword123",
        confirmPassword: "StrongNewPassword123",
      }, "10.3.0.3")
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Cache-Control")).toBe("no-store");
    expect(okRes.headers.get("Set-Cookie")).toContain("Max-Age=0");

    // Password updated in canonical store
    const updatedUser = await UserRepository.findById(user.id);
    expect(updatedUser?.passwordHash).not.toBe("old_hash");

    // Replay rejected
    const replayRes = await resetPassword(
      makeReq("http://localhost/api/auth/reset-password", {
        challengeId,
        resetToken,
        newPassword: "AnotherStrongPassword123",
        confirmPassword: "AnotherStrongPassword123",
      }, "10.3.0.4")
    );
    expect(replayRes.status).toBe(400);
  });
});
