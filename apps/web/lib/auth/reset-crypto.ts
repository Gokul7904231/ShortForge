import crypto from "crypto";
import { z } from "zod";

export const forgotPasswordEmailSchema = z.string().trim().toLowerCase().email();

export const verifyResetCodeSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be 6 digits."),
});

export const passwordPolicySchema = z
  .string()
  .min(12, "Password must be at least 12 characters long.")
  .max(128, "Password must not exceed 128 characters.")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter.")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter.")
  .regex(/\d/, "Password must contain at least one digit.");

export function normalizeEmail(email: string): string {
  if (!email || typeof email !== "string") return "";
  return email.trim().toLowerCase();
}

export function getResetPepper(): string {
  const pepper = process.env.PASSWORD_RESET_TOKEN_PEPPER;
  if (!pepper || pepper.length < 32) {
    throw new Error(
      "PASSWORD_RESET_TOKEN_PEPPER must be configured with at least 32 characters."
    );
  }
  return pepper;
}

export function generateOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function generateResetToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hmacHash(purpose: "otp" | "reset_grant", scope: string, value: string): string {
  const pepper = getResetPepper();
  return crypto
    .createHmac("sha256", pepper)
    .update(`${purpose}:${scope}:${value}`, "utf8")
    .digest("hex");
}

export function timingSafeEqualHex(expectedHex: string, actualHex: string): boolean {
  if (!expectedHex || !actualHex || expectedHex.length !== actualHex.length) {
    return false;
  }
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(actualHex, "hex");
  if (expected.length !== actual.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, actual);
}

export function getOtpTtlMs(): number {
  const minutes = Number(process.env.PASSWORD_RESET_OTP_TTL_MINUTES) || 15;
  return Math.max(1, minutes) * 60 * 1000;
}

export function getGrantTtlMs(): number {
  const minutes = Number(process.env.PASSWORD_RESET_GRANT_TTL_MINUTES) || 10;
  return Math.max(1, minutes) * 60 * 1000;
}
