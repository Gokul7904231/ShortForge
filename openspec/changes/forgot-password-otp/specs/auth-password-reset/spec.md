# Specification: Auth Password Reset (OTP)

## Endpoint 1: `POST /api/auth/forgot-password`
- **SHALL** validate email syntax with `zod` and normalize with `trim().toLowerCase()`.
- **MUST** enforce per-email rate limit (max 3/hour) and per-IP rate limit (max 10/hour).
- **MUST (Anti-enumeration):** return an identical HTTP `200` and generic JSON body `{ success: true, message: "If an account exists for that email, a verification code has been sent." }` whether the user exists, is disabled, is rate-limited, has invalid email syntax, or if SMTP delivery fails.
- **SHALL** invalidate all prior unconsumed reset challenges for that user before issuing a new one.
- **SHALL** generate a CSPRNG 6-digit OTP (`crypto.randomInt(100000, 1000000)`) and store ONLY its HMAC-SHA256 hash scoped with `PASSWORD_RESET_TOKEN_PEPPER` (fail-closed if missing or `< 32` chars in production), purpose (`otp`), and user ID. TTL = 15 minutes.
- **SHALL** send email via server-side transport with bounded timeouts (`<= 10s`); log transport failures server-side without exposing OTPs, tokens, or altering the HTTP response.
- **MUST** return `Cache-Control: no-store`.

### Scenario: Anti-enumeration
- **GIVEN** an existing user, a nonexistent user, a disabled user, a rate-limited email, and a failing SMTP transport
- **WHEN** `POST /api/auth/forgot-password` is called for each
- **THEN** every response is HTTP `200` with the identical generic JSON body and `Cache-Control: no-store`.

## Endpoint 2: `POST /api/auth/verify-reset-code`
- **SHALL** validate `email` and 6-digit numeric `otp` (accepts `code` alias).
- **SHALL** look up the latest active, unconsumed reset challenge for the normalized email.
- **MUST** use constant-time hash comparison (`crypto.timingSafeEqual`).
- **MUST** enforce TTL (15 min) and max 5 failed attempts; on the 5th failure the challenge is locked/invalidated and returns HTTP `400`.
- **SHALL** on success mark the challenge verified/consumed for OTP and issue a single-use 32-byte CSPRNG `resetToken` (`base64url`), storing only its HMAC-SHA256 hash with a 10-minute TTL.
- **MUST** return `Cache-Control: no-store`.

### Scenario: Attempt lockout
- **GIVEN** an active OTP challenge
- **WHEN** 5 incorrect OTPs are submitted
- **THEN** the challenge is invalidated and a 6th attempt with the real OTP fails with HTTP `400`.

## Endpoint 3: `POST /api/auth/reset-password`
- **SHALL** validate `resetToken` and hardened password policy: min 12 chars, max 128 chars, at least 1 uppercase, 1 lowercase, 1 digit.
- **SHALL** atomically verify and mark the reset grant consumed (strictly single-use).
- **SHALL** update the password hash/salt in the canonical auth store (`UserRepository`), revoke Firebase refresh tokens when `adminAuth` is active, and invalidate all remaining reset challenges for the user.
- **SHALL** clear active session cookies (`__session`).
- **SHALL** append a redacted audit log event (`PASSWORD_RESET`, `uid`, timestamp; NEVER logs OTP, token, or password).
- **MUST** return `Cache-Control: no-store`.

### Scenario: Single-use grant replay
- **GIVEN** a consumed `resetToken`
- **WHEN** `POST /api/auth/reset-password` is called again with the same `resetToken`
- **THEN** the request fails with HTTP `400`.

## Email & HTTP Security Invariants
- `PasswordResetEmail.tsx` rendered via `@react-email/render` produces both HTML and plain-text (`{ plainText: true }`).
- Zero open-tracking `<img>` pixels, zero click-tracking links, explicit expiry notice, fixed server-side `From` header.
- All 3 API routes return `Cache-Control: no-store`.
- `/forgot-password` loads zero third-party analytics/scripts; token/OTP is never placed in URL query params or `localStorage`, and never consumed on `GET`.
