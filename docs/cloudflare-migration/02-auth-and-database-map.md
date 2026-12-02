# ShortForge Authentication & Database Architecture Map (Phase 0)

**Date**: 2026-11-13  
**Auditor**: Antigravity Platform Engineering & Migration Lead  
**Scope**: Complete mapping of Authentication flows, Session Management, Better Auth status, and Firestore collections/schemas.

---

## 1. Authentication Architecture Mapping

ShortForge operates a dual-layer authentication architecture: client-side Firebase Auth + server-side signed session cookies (`fos_...`).

```
[Browser / Client]
       │
       ├─ 1. Sign In with Google / Email/Password (Firebase Client SDK)
       │     └─ Obtains Firebase ID Token (RS256 JWT signed by Google)
       │
       ├─ 2. POST /api/auth/login or /api/auth/signup (with ID Token or credentials)
       │     └─ apps/web/lib/auth/auth.ts verifies identity
       │     └─ Issues HTTP-Only Cookie: __session = fos_<payloadB64>.<hmacSignature>
       │
       └─ 3. Subsequent API Requests
             └─ Cookie: __session=fos_...
             └─ apps/web/middleware.ts edge-decodes role in <1ms without DB lookup
             └─ Route Handlers invoke verifySession(req) for role authorization
```

### 1.1 Session Token Format (`jwt-session.ts`)
- **Cookie Name**: `__session` (RFC-compliant for hosting environments with single-cookie headers).
- **Format**: `fos_${base64url(payload)}.${hmacSha256Signature}`
- **Payload Schema**:
  ```typescript
  interface SessionPayload {
    uid: string;
    email: string;
    role: "USER" | "CREATOR" | "EDITOR" | "ADMIN" | "OWNER";
    iat: number;
    exp: number; // 24-hour expiration default
  }
  ```
- **Signing Algorithm**: HMAC-SHA256 (`crypto.createHmac`) using `INTERNAL_API_SECRET_KEY`.
- **Edge Compatibility**: `apps/web/middleware.ts:32-48` decodes and verifies this token at the edge using standard Base64URL and timing-safe comparison.

### 1.2 Service / System Authentication
- Internal daemon workers and automation tasks pass the system secret via:
  - Header: `Authorization: Bearer <INTERNAL_API_SECRET_KEY>` or `x-worker-secret: <RENDER_WORKER_SECRET>`
- Handled at `apps/web/lib/auth/auth.ts:24-37`: grants internal `system_internal_service` caller with `OWNER` role.

---

## 2. Better Auth Forensic Audit & Retirement Plan

### 2.1 File & Module Inventory
- **File**: `apps/web/lib/auth.ts` (49 lines).
- **Dependency**: `better-auth@^1.7.1`, `better-sqlite3@^12.11.1` (`apps/web/package.json:54-55`).
- **Database File**: `data/auth.db` (initialized at `apps/web/lib/auth.ts:14,20`).
- **Endpoint**: `apps/web/app/api/auth/[...all]/route.ts` (4 lines).

### 2.2 Consumer Search Evidence
A repository-wide AST/regex scan for imports of `@/lib/auth` revealed:
- **`apps/web/app/api/auth/[...all]/route.ts` is the sole importer of `apps/web/lib/auth.ts`**.
- Zero frontend pages or components import `createAuthClient` from `better-auth/react`.
- Zero application API routes (`/api/generate-video`, `/api/user/quota`, `/api/jobs/*`) consume Better Auth.
- All 51 active routes import from `apps/web/lib/auth/auth.ts` (FactoryOS / Firebase Auth).

### 2.3 Retirement Recommendation
`better-sqlite3` is a compiled C++ native addon that cannot run inside the Cloudflare Workers V8 isolate. Because Better Auth is completely orphaned from the application's production flows:
- **Recommendation**: Formally deprecate and remove `apps/web/lib/auth.ts` and `apps/web/app/api/auth/[...all]/route.ts` during Phase 2.
- **Safety Gate**: Retain existing user credentials in Firestore collection `users` and `admins`. Zero user identity loss occurs upon retiring Better Auth.

---

## 3. Authoritative Firestore Database Schema Map

Firestore is the primary application system of record. Below is the verified inventory of all collections accessed across `apps/web`:

| Collection Name | Access Frequency | Key Operations | Schema / Payload Description |
|---|---|---|---|
| **`videos`** | **64 files** (Primary) | CRUD, queries, transactions | Authoritative video job manifests: `jobId`, `userId`, `tier`, `topic`, `status` (`queued` \| `processing` \| `completed` \| `failed`), `progress`, `quizData`, `scenes`, `videoUrl`, `artifactSha256`, `executionToken`, `dispatchedAt`. |
| **`quotas`** | **17 files** | Read, increment, atomic check | User generation quota: `userId`, `tier` (`BASIC` \| `CREATOR` \| `ADMIN`), `limit` (default 5), `completed`, `reserved`, `totalUsed`, `periodType: "LIFETIME"`. |
| **`schedules`** | **9 files** | List, create, cancel | Automated recurring video generation schedules: `userId`, `cronExpression`, `topic`, `engineId`, `status`. |
| **`drive_connections`** | **8 files** | Read, update tokens | User Google Drive OAuth connections: `userId`, `refreshToken`, `accessToken`, `folderId`, `status`. |
| **`jobs`** | **8 files** | Task status tracking | Overseer/Mission task DAG records: `jobId`, `missionId`, `floorId`, `status`, `progress`. |
| **`visual_assets`** | **7 files** | Query, resolve | Cached background image metadata: `assetId`, `topic`, `b2Key`, `sha256`, `url`. |
| **`password_resets`** | **6 files** | Write, query code | Ephemeral password reset tokens: `email`, `code`, `expiresAt`, `used`. |
| **`quizzes`** | **6 files** | Draft caching | Generated quiz question drafts and curated sets: `topic`, `questions`, `hook`, `version`. |
| **`users`** | **5 files** | Query by email/uid | Canonical user profile: `id`, `email`, `normalizedEmail`, `name`, `role`, `status: "ACTIVE"`. |
| **`admins`** | **4 files** | Lookup, bootstrap | Admin roles & permissions: `uid`, `email`, `role: "OWNER" \| "ADMIN" \| "EDITOR"`, `active`. |
| **`canva_connections`** | **3 files** | Read, refresh | Canva OAuth 2.0 PKCE tokens: `userId`, `accessToken`, `refreshToken`, `expiresAt`. |
| **`computeConnections`** | **2 files** | Connection lookup | External compute credentials (e.g. Kaggle, Colab): `connectionId`, `userId`, `providerId`, `encryptedToken`. |

---

## 4. Cloudflare Workers Firestore Adapter Architecture

To maintain ₹0/month without migrating databases or breaking existing data:
1. **No Data Rewrite**: Retain Firestore collections, field names, and document IDs.
2. **REST API Transport**: Replace the heavy `firebase-admin` gRPC Node client with the standard **Firestore REST API** (`https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`).
3. **Authentication Dual-Mode**:
   - **User Calls**: Pass Firebase ID token (`Authorization: Bearer <idToken>`) so Firestore Security Rules are evaluated.
   - **Server / Worker Calls**: Use service-account JSON credentials to mint short-lived Google OAuth2 tokens via standard Web Crypto (`crypto.subtle` RS256 signing of JWT).
4. **Adapter Interface**: Provide a drop-in `FirestoreRestClient` implementing `.collection().doc().get()`, `.set()`, `.update()`, and `.delete()`.

