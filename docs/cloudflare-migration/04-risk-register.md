# ShortForge Cloudflare Migration Risk Register (Phase 0)

**Date**: 2026-11-13  
**Auditor**: Antigravity Platform Engineering & Migration Lead  
**Scope**: Risk identification, probability/impact rating, detection mechanisms, mitigations, and fail-closed controls under the ₹0/month budget policy.

---

## 1. Risk Matrix & Register

| Risk ID | Risk Category | Description | Probability | Impact | Detection Mechanism | Mitigation Strategy | Rollback Trigger |
|---|---|---|---|---|---|---|---|
| **R-01** | **Billing / Policy** | Cloudflare R2 activation requires entering a payment method or credit card during subscription checkout. | **HIGH** | **HIGH** | Preflight account subscription probe via Cloudflare Dashboard / API. | Fail-closed: Stop R2 setup immediately. Mark `BLOCKED_BY_BILLING_POLICY`. Retain existing Cloudinary, Google Drive, and InstaBox storage without altering budget policy. | Any prompt requesting payment credentials or card entry. |
| **R-02** | **Runtime Boundary** | Attempting to bundle or invoke native C++ addons (`better-sqlite3`, `sharp`) inside Cloudflare Workers isolate. | **MEDIUM** | **HIGH** | `npx vinext check` and preflight build scan (`check-cloudflare-free.mjs`). | Retire orphaned Better Auth prototype (`apps/web/lib/auth.ts`); configure `unoptimized: true` on images; keep `sharp` strictly in offline scratch scripts. | Build failure on `.node` or C++ native bindings. |
| **R-03** | **Execution Boundary** | Long-running video rendering (FFmpeg/Pillow) attempted within Worker HTTP request context. | **LOW** | **CRITICAL** | Workers 10ms CPU limit / 30s wall-clock timeout breaches. | Enforce architectural split: Workers handle only request validation and Firestore queue dispatch. All physical FFmpeg/TTS execution remains strictly on **InstaBox**. | Any attempt to spawn `ffmpeg` or `python` inside Workers request. |
| **R-04** | **Quota Overrun** | Cloudflare Workers Free request limit (100,000 requests/day) or Queues limit (10,000 operations/day) exceeded. | **LOW** | **MEDIUM** | Real-time quota metrics probe and daily threshold alarms at 70%, 85%, and 95%. | Implement Edge rate limiting, browser caching for static assets, and client polling backoff (2.5s–6s interval with max 5-minute timeout). | Cloudflare daily operations reach 90% threshold. |
| **R-05** | **Auth Transport** | `firebase-admin` Node.js SDK gRPC transport failure inside Workers V8 isolate. | **HIGH** | **HIGH** | Preflight module import and unit test execution in Workers environment. | Replace heavy `firebase-admin` Node client with lightweight Firestore REST adapter using Google Cloud OAuth2 service account tokens. | Auth verification failure on valid user session cookies. |
| **R-06** | **State Split-Brain** | Zombie render workers completing jobs after lease expiration or queue requeue. | **LOW** | **HIGH** | `/api/rendering/callback` fencing token verification. | Enforce monotonic fencing token checks in callback route; stale workers with outdated tokens are rejected with HTTP 409 Conflict. | Stale worker overwrites newer job artifact. |
| **R-07** | **Rollback Inability** | Production Render environment damaged or deleted during migration experiments. | **LOW** | **CRITICAL** | Git status, branch isolation, and Render service health checks (`render-keepalive.yml`). | Rule 2 & 3: Render service and `.env.render.production` are strictly preserved and untouched. No DNS or production traffic cutover without explicit approval. | Render service downtime or broken build. |

---

## 2. Zero-Bill & Free-Plan Threshold Controls

To guarantee ₹0/month infrastructure spend, the platform enforces hard code-level limits:

1. **Workers Free Limits**:
   - Max 100,000 requests/day.
   - 10 ms CPU execution time per request (Workers Free).
   - 128 MB memory limit per isolate.
   - Max 50 subrequests per invocation.
2. **Queues Free Limits**:
   - Max 10,000 operations/day (messages carry only job IDs and metadata, never raw media bytes).
   - 24-hour message retention window.
3. **R2 Free Allowance**:
   - 10 GB-month Standard storage.
   - 1,000,000 Class A operations (writes/uploads)/month.
   - 10,000,000 Class B operations (reads)/month.
   - Prohibit auto-renewing overages.
4. **Cloudflare Images Policy**:
   - Free transformation of external images only.
   - **Prohibit** Cloudflare hosted Images storage (which requires paid subscription).

---

## 3. Phase 0 Exit Gate Assessment

| Exit Gate Requirement | Verified Repository Evidence | Status |
|---|---|---|
| **Repository Root & Monorepo Structure Identified** | Root workspace + `apps/web` (Next.js 16.2.12) + `services/rendering-engine` | **PASS** |
| **Every Route & Page Cataloged** | 194 App Router routes; 0 Pages Router routes | **PASS** |
| **All Native Modules & Built-ins Audited** | `child_process` (35 files in `factoryos`, 0 in UI), `better-sqlite3` (isolated to `lib/auth.ts`), `sharp` (0 in prod) | **PASS** |
| **Auth System & Better Auth Audited** | Better Auth isolated to `app/api/auth/[...all]`; canonical auth uses `apps/web/lib/auth/auth.ts` | **PASS** |
| **Database Collections & Schemas Mapped** | 12 primary Firestore collections mapped (`videos`, `quotas`, `users`, etc.) | **PASS** |
| **Job Orchestration & Storage Flow Traced** | Control plane (`apps/web`) vs Execution plane (`services/rendering-engine`) verified | **PASS** |
| **Zero Critical Unclassified Components** | All components classified into `CLOUDFLARE_READY`, `NEEDS_ADAPTER`, or `INSTABOX_ONLY` | **PASS** |

**Phase 0 Exit Gate Decision**: **CLEARED / READY FOR PHASE 1**.

