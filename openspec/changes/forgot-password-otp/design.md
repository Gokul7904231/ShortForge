# Design: Hardened Forgot-Password OTP Flow

## Architecture
We reuse and harden the existing canonical ShortForge auth & mail modules instead of creating duplicate layers:

1. **Crypto Module (`apps/web/lib/auth/reset-crypto.ts`)**
   - `normalizeEmail(email)` — `trim().toLowerCase()`.
   - `generateOtp()` — `crypto.randomInt(100000, 1000000).toString()`.
   - `generateResetToken()` — `crypto.randomBytes(32).toString("base64url")`.
   - `getResetPepper()` — reads `process.env.PASSWORD_RESET_TOKEN_PEPPER`; fails closed if missing or `< 32` chars.
   - `hmacHash(purpose, scope, value)` — HMAC-SHA256 using pepper over `${purpose}:${scope}:${value}`.
   - `timingSafeEqualHex(a, b)` — constant-time buffer compare.
   - `validateNewPassword(password)` — enforces 12–128 chars, 1 uppercase, 1 lowercase, 1 digit.

2. **Canonical Store (`apps/web/lib/auth/password-reset-repository.ts`)**
   - Existing Firestore collection `password_resets` (with in-memory dev/test fallback).
   - Fields: `id`, `userId`, `email`, `normalizedEmail`, `otpHash`, `createdAt`, `expiresAt`, `attempts`, `maxAttempts`, `consumedAt`, `resetTokenHash`, `resetTokenExpiresAt`, `grantConsumedAt`.
   - Atomic single-use consumption via `consumeResetGrant(resetTokenHash)` so concurrent replays fail.

3. **Email Template (`apps/web/emails/PasswordResetEmail.tsx`)**
   - Built with `@react-email/components` (`Html`, `Head`, `Body`, `Container`, `Heading`, `Text`, `Section`, `Hr`).
   - Rendered to both HTML and plain text via `@react-email/render`.
   - Zero `<img>` tracking pixels, zero external tracking links, high-contrast 6-digit code box, explicit expiry text.

4. **Mail Transport (`apps/web/lib/mail/transporter.ts` + `apps/web/lib/auth/email/BrevoEmailService.ts`)**
   - Uses `nodemailer` with `connectionTimeout: 10000`, `greetingTimeout: 10000`, `socketTimeout: 10000`.
   - Supports Mailpit (`127.0.0.1:1025`, `SMTP_SECURE=false`) and production STARTTLS (`587`) / implicit TLS (`465`).
   - Fixed `From` from `process.env.MAIL_FROM` (defaults to `ShortForge <noreply@gokul.software>`).
   - Injectable transport setter for deterministic unit/integration testing.

5. **Frontend UI (`apps/web/app/forgot-password/page.tsx`)**
   - 3-step state machine: Step 1 (Email) → Step 2 (6-digit OTP + resend cooldown) → Step 3 (New password + live 12-char/complexity checklist).
   - React state only for `resetToken` (never `localStorage` or URL params).
   - Strictly bound to `tokens.css` (`--surface-0`..`--surface-3`, `--color-primary`, `--font-display`, `--font-sans`, `--font-mono`).
   - All 4 mandatory states: Loading (skeleton shimmer), Empty/Initial, Error (high-contrast alert + retry), Active/Focus (`ring-2 ring-amber-500/80 ring-offset-2 ring-offset-slate-950`).
   - Link added on `apps/web/app/login/page.js` pointing to `/forgot-password`.

6. **Session Revocation**
   - `apps/web/lib/auth/firebase-admin.ts` already calls `adminAuth.verifySessionCookie(sessionCookie, true)` (`checkRevoked: true`).
   - `POST /api/auth/reset-password` clears the `__session` cookie and invokes `adminAuth.revokeRefreshTokens(user.id)` when Firebase Admin is configured.
