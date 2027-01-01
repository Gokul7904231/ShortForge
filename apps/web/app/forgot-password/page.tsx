"use client";

import { useState, useEffect, FormEvent } from "react";
import Link from "next/link";

type Step = "email" | "otp" | "password" | "done";

const RESEND_COOLDOWN_SECONDS = 30;

const FOCUS_RING =
  "focus:outline-none focus:ring-2 focus:ring-amber-500/80 focus:ring-offset-2 focus:ring-offset-slate-950";

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const rules = [
    { label: "At least 12 characters", met: newPassword.length >= 12 },
    { label: "Maximum 128 characters", met: newPassword.length > 0 && newPassword.length <= 128 },
    { label: "One uppercase letter (A-Z)", met: /[A-Z]/.test(newPassword) },
    { label: "One lowercase letter (a-z)", met: /[a-z]/.test(newPassword) },
    { label: "One digit (0-9)", met: /\d/.test(newPassword) },
    {
      label: "Passwords match",
      met: confirmPassword.length > 0 && newPassword === confirmPassword,
    },
  ];
  const passwordValid = rules.every((r) => r.met);

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      setNotice(
        data?.message ||
          "If an account exists for that email, a verification code has been sent."
      );
      setStep("otp");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch {
      setError("Network error while requesting code. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResendOtp() {
    if (cooldown > 0 || loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      setNotice(
        data?.message ||
          "If an account exists for that email, a verification code has been sent."
      );
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch {
      setError("Unable to resend code right now. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/verify-reset-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp: otp.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data?.resetToken) {
        setError(data?.error || "Invalid or expired verification code.");
        return;
      }
      setChallengeId(data.challengeId || "");
      setResetToken(data.resetToken);
      setNotice("Code verified. Choose a strong new password.");
      setStep("password");
    } catch {
      setError("Network error while verifying code. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!passwordValid) {
      setError("Please satisfy all password requirements below.");
      return;
    }
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId,
          resetToken,
          newPassword,
          confirmPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setError(data?.error || "Unable to reset password. Please try again.");
        return;
      }
      setResetToken("");
      setChallengeId("");
      setOtp("");
      setNewPassword("");
      setConfirmPassword("");
      setStep("done");
    } catch {
      setError("Network error while resetting password. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main
      className="min-h-screen w-full flex items-center justify-center px-4 py-10"
      style={{ backgroundColor: "var(--surface-0)", color: "var(--text-primary)" }}
    >
      <div
        className="w-full max-w-md rounded-2xl p-6 sm:p-8 border"
        style={{
          backgroundColor: "var(--surface-1)",
          borderColor: "var(--border-medium)",
          boxShadow: "var(--shadow-lg)",
        }}
      >
        <header className="mb-6">
          <p
            className="text-[11px] font-semibold uppercase mb-2"
            style={{
              color: "var(--color-primary)",
              letterSpacing: "var(--tracking-wide)",
              fontFamily: "var(--font-mono)",
            }}
          >
            ShortForge Security
          </p>
          <h1
            className="text-2xl font-semibold"
            style={{
              fontFamily: "var(--font-display)",
              letterSpacing: "var(--tracking-tight)",
              color: "var(--text-primary)",
            }}
          >
            {step === "email" && "Reset your password"}
            {step === "otp" && "Enter verification code"}
            {step === "password" && "Set new password"}
            {step === "done" && "Password updated"}
          </h1>
          <p
            className="text-sm mt-1.5"
            style={{ color: "var(--text-secondary)", fontFamily: "var(--font-sans)" }}
          >
            {step === "email" &&
              "Enter your account email and we will send a 6-digit verification code."}
            {step === "otp" &&
              `If an account exists for ${email}, enter the 6-digit code we sent.`}
            {step === "password" &&
              "Create a new password meeting all security requirements."}
            {step === "done" &&
              "Your password has been updated and active sessions were revoked."}
          </p>
        </header>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border px-3.5 py-3 text-sm"
            style={{
              backgroundColor: "rgba(239, 68, 68, 0.12)",
              borderColor: "rgba(239, 68, 68, 0.4)",
              color: "#fecaca",
            }}
          >
            <p>{error}</p>
          </div>
        )}

        {notice && !error && step !== "done" && (
          <div
            role="status"
            className="mb-4 rounded-lg border px-3.5 py-3 text-sm"
            style={{
              backgroundColor: "var(--color-accent-muted)",
              borderColor: "rgba(6, 182, 212, 0.35)",
              color: "#cffafe",
            }}
          >
            {notice}
          </div>
        )}

        {loading ? (
          <div aria-busy="true" className="space-y-4">
            <div
              className="h-4 w-28 rounded animate-pulse"
              style={{ backgroundColor: "var(--surface-3)" }}
            />
            <div
              className="h-12 w-full rounded-lg animate-pulse"
              style={{ backgroundColor: "var(--surface-2)" }}
            />
            <div
              className="h-12 w-full rounded-lg animate-pulse"
              style={{ backgroundColor: "var(--surface-3)" }}
            />
          </div>
        ) : step === "email" ? (
          <form onSubmit={handleRequestOtp} className="space-y-4">
            <div>
              <label
                htmlFor="reset-email"
                className="block text-xs font-semibold uppercase mb-2"
                style={{
                  color: "var(--text-secondary)",
                  letterSpacing: "var(--tracking-wide)",
                }}
              >
                Email address
              </label>
              <input
                id="reset-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="operator@shortforge.io"
                className={`w-full min-h-[44px] rounded-lg px-3.5 py-2.5 text-sm border transition-colors ${FOCUS_RING}`}
                style={{
                  backgroundColor: "var(--surface-2)",
                  borderColor: "var(--border-medium)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <button
              type="submit"
              className={`w-full min-h-[44px] rounded-lg font-semibold text-sm transition-colors cursor-pointer ${FOCUS_RING}`}
              style={{
                backgroundColor: "var(--color-primary)",
                color: "var(--text-on-accent)",
              }}
            >
              Send verification code
            </button>
          </form>
        ) : step === "otp" ? (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div>
              <label
                htmlFor="reset-otp"
                className="block text-xs font-semibold uppercase mb-2"
                style={{
                  color: "var(--text-secondary)",
                  letterSpacing: "var(--tracking-wide)",
                }}
              >
                6-digit code
              </label>
              <input
                id="reset-otp"
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                autoComplete="one-time-code"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                placeholder="000000"
                className={`w-full min-h-[48px] rounded-lg px-3.5 py-2.5 text-center text-2xl tracking-[0.35em] border ${FOCUS_RING}`}
                style={{
                  backgroundColor: "var(--surface-2)",
                  borderColor: "var(--border-medium)",
                  color: "var(--color-primary)",
                  fontFamily: "var(--font-mono)",
                }}
              />
            </div>

            <button
              type="submit"
              disabled={otp.length !== 6}
              className={`w-full min-h-[44px] rounded-lg font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 ${FOCUS_RING}`}
              style={{
                backgroundColor: "var(--color-primary)",
                color: "var(--text-on-accent)",
              }}
            >
              Verify code
            </button>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={cooldown > 0}
                className={`min-h-[44px] px-2 text-xs font-medium cursor-pointer disabled:opacity-50 ${FOCUS_RING}`}
                style={{ color: "var(--color-accent)" }}
              >
                {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep("email");
                  setError(null);
                  setNotice(null);
                }}
                className={`min-h-[44px] px-2 text-xs font-medium cursor-pointer ${FOCUS_RING}`}
                style={{ color: "var(--text-secondary)" }}
              >
                Change email
              </button>
            </div>
          </form>
        ) : step === "password" ? (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div>
              <label
                htmlFor="new-password"
                className="block text-xs font-semibold uppercase mb-2"
                style={{
                  color: "var(--text-secondary)",
                  letterSpacing: "var(--tracking-wide)",
                }}
              >
                New password
              </label>
              <input
                id="new-password"
                type="password"
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 12 characters"
                className={`w-full min-h-[44px] rounded-lg px-3.5 py-2.5 text-sm border ${FOCUS_RING}`}
                style={{
                  backgroundColor: "var(--surface-2)",
                  borderColor: "var(--border-medium)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div>
              <label
                htmlFor="confirm-password"
                className="block text-xs font-semibold uppercase mb-2"
                style={{
                  color: "var(--text-secondary)",
                  letterSpacing: "var(--tracking-wide)",
                }}
              >
                Confirm password
              </label>
              <input
                id="confirm-password"
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat new password"
                className={`w-full min-h-[44px] rounded-lg px-3.5 py-2.5 text-sm border ${FOCUS_RING}`}
                style={{
                  backgroundColor: "var(--surface-2)",
                  borderColor: "var(--border-medium)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <ul className="space-y-1.5 text-xs" style={{ fontFamily: "var(--font-mono)" }}>
              {rules.map((r) => (
                <li
                  key={r.label}
                  className="flex items-center gap-2"
                  style={{ color: r.met ? "var(--color-success)" : "var(--text-muted)" }}
                >
                  <span aria-hidden="true">{r.met ? "✓" : "○"}</span>
                  <span>{r.label}</span>
                </li>
              ))}
            </ul>

            <button
              type="submit"
              disabled={!passwordValid}
              className={`w-full min-h-[44px] rounded-lg font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 ${FOCUS_RING}`}
              style={{
                backgroundColor: "var(--color-primary)",
                color: "var(--text-on-accent)",
              }}
            >
              Update password
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div
              className="rounded-lg border px-4 py-3 text-sm"
              style={{
                backgroundColor: "rgba(16, 185, 129, 0.12)",
                borderColor: "rgba(16, 185, 129, 0.35)",
                color: "#a7f3d0",
              }}
            >
              Password reset complete. Sign in with your new password.
            </div>
            <Link
              href="/login"
              className={`w-full min-h-[44px] rounded-lg font-semibold text-sm flex items-center justify-center ${FOCUS_RING}`}
              style={{
                backgroundColor: "var(--color-primary)",
                color: "var(--text-on-accent)",
              }}
            >
              Return to sign in
            </Link>
          </div>
        )}

        <footer className="mt-6 pt-4 border-t text-center" style={{ borderColor: "var(--border-subtle)" }}>
          <Link
            href="/login"
            className={`inline-flex items-center justify-center min-h-[44px] px-3 text-xs font-medium rounded-md ${FOCUS_RING}`}
            style={{ color: "var(--text-secondary)" }}
          >
            ← Back to sign in
          </Link>
        </footer>
      </div>
    </main>
  );
}
