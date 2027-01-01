# Proposal: Hardened Forgot-Password OTP Flow

## Problem Statement
ShortForge currently exposes `/api/auth/forgot-password`, `/api/auth/verify-reset-code`, and `/api/auth/reset-password`, plus an inline modal flow inside `/login`. However:
- No dedicated `/forgot-password` route exists with Industrial Precision (`tokens.css`) styling, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`.
- The existing endpoints have security gaps against the target spec:
  - `POST /api/auth/forgot-password` returns HTTP `429` on rate limits (enabling account enumeration) instead of an identical HTTP `200`.
  - Email validation does not use `zod` syntax verification.
  - `POST /api/auth/verify-reset-code` returns `429` instead of invalidating the challenge and returning `400` on the 5th failed attempt.
  - `POST /api/auth/reset-password` enforces only 8-character passwords instead of 12–128 chars with upper/lower/digit complexity, does not clear active session cookies, and does not return `Cache-Control: no-store`.
  - Transactional email (`BrevoEmailService.ts`) uses inline HTML without `@react-email/render` HTML + plain-text fallback or bounded SMTP timeouts.

## Scope
Deliver a hardened, end-to-end 3-step OTP password reset flow:
1. Request 6-digit OTP (`POST /api/auth/forgot-password`).
2. Verify OTP and issue single-use 32-byte `resetToken` (`POST /api/auth/verify-reset-code`).
3. Reset password, revoke sessions, clear cookies, and log redacted audit event (`POST /api/auth/reset-password`).
4. Dedicated `/forgot-password` UI page matching `DESIGN.md` & `tokens.css` ("Industrial Precision") and a link from `/login`.
5. Automated security tests, build/typecheck verification, and `HITL_HANDOFF.md` for operator-only DNS/secrets/deployment steps.

## Canonical Auth Finding (Verified in Phase 1)
- **Active canonical auth store:** **Firebase Admin + Firestore** (`apps/web/lib/auth/firebase-admin.ts`, `apps/web/lib/auth/user-repository.ts`, `apps/web/lib/auth/password-reset-repository.ts`).
  - Collections: `users`, `admins`, and `password_resets`.
  - Session tokens: FactoryOS signed HMAC/JWT cookie (`__session`, `fos_*`) via `apps/web/lib/auth/session.ts` and `apps/web/lib/auth/jwt-session.ts`, with Firebase Admin session cookie verification (`checkRevoked: true`) for non-`fos_` tokens.
- **Secondary/legacy file (NOT canonical for this flow):** `apps/web/lib/auth.ts` (`better-auth` + SQLite `data/auth.db`). We will NOT create a second auth layer or touch `auth.db`.

## Explicit Non-Goals
- No self-hosted Postal/Listmonk mail servers.
- No second auth layer or parallel user table.
- No live DNS, Resend/Brevo/SES account creation, production `.env.local` edits, SSH/deploy to `box1`, or `git commit`/`push`.
