# Tasks: Hardened Forgot-Password OTP Flow

## Phase 1: Discovery
- [x] Inspect git status, `apps/web/package.json`, and existing auth/mail files
- [x] Confirm canonical auth store (Firebase Admin + Firestore `users`/`admins`/`password_resets` + `fos_` signed session cookie)
- [x] Audit `DESIGN.md` and `tokens.css` ("Industrial Precision")

## Phase 2: OpenSpec Artifacts
- [x] Create `proposal.md`
- [x] Create `specs/auth-password-reset/spec.md`
- [x] Create `design.md`
- [x] Create `tasks.md`

## Phase 3: Backend, Email & Crypto
- [x] Update `apps/web/.env.example` with SMTP, `MAIL_FROM`, `PASSWORD_RESET_TOKEN_PEPPER`, TTL vars
- [x] Create `apps/web/lib/auth/reset-crypto.ts`
- [x] Create `apps/web/emails/PasswordResetEmail.tsx`
- [x] Harden `apps/web/lib/mail/transporter.ts` (bounded timeouts, plain-text support, test seam)
- [x] Update `apps/web/lib/auth/email/BrevoEmailService.ts` to render `PasswordResetEmail` (HTML + plain text)
- [x] Harden `apps/web/lib/auth/password-reset-repository.ts` (atomic single-use grant consumption, `findById`)
- [x] Harden `apps/web/app/api/auth/forgot-password/route.ts` (zod, anti-enum 200, HMAC pepper, `no-store`)
- [x] Harden `apps/web/app/api/auth/verify-reset-code/route.ts` (constant-time compare, 5-attempt lockout -> 400, 32-byte grant, `no-store`)
- [x] Harden `apps/web/app/api/auth/reset-password/route.ts` (12-128 complexity policy, atomic single-use, cookie clear, revoke refresh tokens, `no-store`)

## Phase 4: Frontend UI
- [x] Build `apps/web/app/forgot-password/page.tsx` (3-step state machine, `tokens.css`, 4 mandatory states)
- [x] Add link to `/forgot-password` on `apps/web/app/login/page.js`

## Phase 5: Automated Verification & Ship Gate
- [ ] Run comprehensive security & integration test suite (`vitest`)
- [ ] Run `npm run typecheck` (`tsc --noEmit`)

## Phase 6: HITL Handoff & Hygiene
- [x] Create `openspec/changes/forgot-password-otp/HITL_HANDOFF.md`
- [ ] Run `git status --short` and `git diff --stat`
- [ ] Output final structured report
