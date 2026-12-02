# ShortForge Repository & Runtime Audit (Phase 0)

**Date**: 2026-11-13  
**Auditor**: Antigravity Platform Engineering & Migration Lead  
**Scope**: Complete forensic audit of the ShortForge codebase for Render-to-Cloudflare migration  
**Policy**: Strict ₹0/month budget target; no paid Cloudflare features, no payment method.

---

## 1. Repository & Environment Identity

| Property | Value | Evidence / Verification |
|---|---|---|
| **Repository Root** | `c:\Users\ASUS\OneDrive\Desktop\123\aishorts` | Working directory root |
| **Git Branch** | `main` (tracking `origin/main` & `shortforge/main`) | `git branch -a`, `git status` |
| **Git Working Tree** | Clean tracked state; untracked proof artifacts in `artifacts/`, `docs/migration/` | `git status` |
| **Monorepo Layout** | Root workspace with `apps/web` (Next.js application), `services/rendering-engine` (Python/FFmpeg engine), `packages/` | Root `package.json`, `apps/web/package.json` |
| **Package Manager** | `npm` (v11.17.0), lockfile `apps/web/package-lock.json` | `npm -v`, `package-lock.json` |
| **Node.js Engine** | Node.js `v24.19.0` (Engine requirement: `>=22`) | `node -v`, `apps/web/package.json:engines.node` |
| **Next.js Version** | `16.2.12` (with React `19.2.4`, Turbopack enabled) | `apps/web/package.json:dependencies.next` |
| **Active Deploy Target** | Render Web Service (Stateless Node.js container behind Cloudflare proxy at `shortforge.gokul.software`) | `apps/web/.env.render.production`, `render-keepalive.yml` |
| **Secondary Target** | Legacy `@opennextjs/cloudflare` preview configuration (inactive/archived) | `apps/web/wrangler.toml` |

---

## 2. Application & Routing Architecture

### 2.1 Route Inventory & Paradigm
- **App Router**: **194 routes, layouts, and endpoints** located in `apps/web/app/`.
- **Pages Router**: **0 routes**. The directory `apps/web/pages` **does not exist**. ShortForge is 100% App Router.
- **Middleware / Edge Proxy**: `apps/web/middleware.ts` (217 lines).
  - Already contains an Edge-compatible signed session decoder (`decodeEdgeSessionRole` at `apps/web/middleware.ts:32-48`) using Base64URL parsing and token structure validation without Node native addons.
  - Controls access to public paths (`/login`, `/api/health`, `/api/published-video`, etc.) and redirects authenticated users from `/` to `/dashboard`.
  - Canonical 1:1 legacy route redirects (`/new-ui/*` -> `/dashboard`, `/media/library`, `/engines`).
- **Server-Side Rendering (SSR) & Static**:
  - `apps/web/app/(os)/layout.tsx`: Root dashboard layout with sidebar navigation, theme providers, and live SSE event connections.
  - Dynamic route parameters: `[userId]`, `[videoId]`, `[jobId]`, `[previewId]`, `[recipeId]`, `[missionId]`.
  - `export const dynamic = "force-dynamic"` on API routes requiring live DB or header resolution (e.g. `apps/web/app/api/health/route.ts:9`, `apps/web/app/api/factory-state/route.ts:7`).
- **Image Optimization**:
  - Configured with `images: { unoptimized: true }` in `apps/web/next.config.mjs:9`.
  - Native `sharp` is **not** used for runtime Next.js image optimization in production (only present in offline benchmark scripts under `apps/web/scratch/`).

---

## 3. Runtime Dependency & Native Addon Forensic Audit

Every file in `apps/web` was scanned for Node.js built-ins, native C++ bindings, and threading APIs.

| Dependency / API | Total Files | Location & Scope in Repository | Workers Compatibility Assessment |
|---|---|---|---|
| `child_process` / `node:child_process` | 35 files | Located strictly in `apps/web/factoryos/core` (`LocalRenderAdapter.ts`, `BlenderMcpAdapter.ts`, `RenderArtifactVerifier.ts`, `LocalComputeProvider.ts`) and test suites. **Zero occurrences** in App Router pages or client UI. | **STUB / UNSUPPORTED ON WORKERS**. Cloudflare Workers provides only a non-functional stub for `child_process`. Native execution must stay on **InstaBox**. |
| `worker_threads` | 0 files | **None**. Clean. | **N/A** |
| `better-sqlite3` | 9 files | `apps/web/lib/auth.ts:2` (Better Auth database initialization), `apps/web/lib/safe-sqlite.ts:13`, `apps/web/ai/benchmark-db.ts:11`, and 6 files in `apps/web/scratch/`. | **NATIVE C++ ADDON — INCOMPATIBLE WITH WORKERS**. Cannot be bundled into Cloudflare Workers isolate. |
| `sqlite3` | 0 files | Excluded via `next.config.mjs:14,89`. | **INCOMPATIBLE**. |
| `node:fs` / `fs` | 236 files | Predominantly in `factoryos/core` local cache, checkpoint stores, asset templates, and disk logging (`process.cwd() + "/data"`). | **VIRTUAL / EPHEMERAL ONLY**. Workers provides an in-memory virtual `node:fs`; `/tmp` is non-persistent and request-isolated. Persistent state must use Firestore or R2. |
| `process.cwd()` | 172 files | Used throughout `factoryos/core` to resolve `./data` and local configurations. | **REQUIRES ADAPTATION**. Edge Workers do not have a persistent local root working directory. |
| `net` / `tls` / `http2` | 0 files | Zero direct imports in production application code. | **COMPATIBLE**. |
| `dns` | 1 file | `apps/web/factoryos/core/rendering/ArtifactResolver.ts` | **COMPATIBLE** via standard fetch / Web APIs. |
| `better-auth` | 1 file | `apps/web/lib/auth.ts:1`. **Imported by exactly one file**: `apps/web/app/api/auth/[...all]/route.ts`. | **ISOLATED / RETIRABLE**. Zero other consumers across the entire 194-route application. |
| `firebase-admin` | 2 files | `apps/web/lib/firebase-admin.ts:1`, `apps/web/lib/auth/firebase-admin.ts:5`. | **NEEDS REST ADAPTER**. Heavy Node.js gRPC transport in SDK must be adapted to Firestore REST API for Workers. |
| `mongodb` | 11 files | `apps/web/factoryos/core` stores (`TreasuryLedger.ts`, `MongoDBClient.ts`). Already has verified zero-crash `InMemoryTreasuryLedger` fallback when `FACTORYOS_MONGO_URI` is unset. | **CANONICAL IN-MEMORY / REST FALLBACK**. |
| `sharp` | 6 files | Only in `apps/web/scratch/` offline test scripts. Zero production imports. | **EXCLUDED**. |

---

## 4. Authentication Architecture & State Audit

### 4.1 Production Authentication System (`apps/web/lib/auth/auth.ts`)
- **System of Record**: FactoryOS Auth (`apps/web/lib/auth/auth.ts` + `firebase-admin.ts` + `jwt-session.ts`).
- **Consumers**: **51 distinct API routes** and test suites rely directly on `verifySession()` from `apps/web/lib/auth/auth.ts`.
- **Session Mechanism**:
  1. Primary: Cryptographically signed HMAC-SHA256 session cookie (`__session = fos_<payloadB64>.<signature>`) via `apps/web/lib/auth/jwt-session.ts`.
  2. Edge Compatibility: Can be verified in Workers without native modules using `crypto.createHmac` or Web Crypto `crypto.subtle`.
  3. System / Internal Secret: `INTERNAL_API_SECRET_KEY` evaluated in constant-time comparison for automated service calls.
  4. Firebase Admin Session Cookie verification: Fallback for Google OAuth tokens.

### 4.2 Better Auth Audit (`apps/web/lib/auth.ts`)
- **File**: `apps/web/lib/auth.ts` (49 lines).
- **Installed Version**: `better-auth@^1.7.1` (`apps/web/package.json:54`).
- **Storage Driver**: `better-sqlite3` targeting local SQLite file `data/auth.db` (`apps/web/lib/auth.ts:14,20`).
- **Direct Consumers**:
  - `apps/web/app/api/auth/[...all]/route.ts:1-4`: Exposes `toNextJsHandler(auth)`.
  - **Zero frontend components import Better Auth clients (`createAuthClient`)**.
  - **Zero other API routes import Better Auth**.
- **Assessment**: Better Auth was introduced as an exploratory prototype. It currently blocks edge compilation due to `better-sqlite3` native bindings. Because no production user flows or UI components consume it, it can be isolated or retired cleanly.

---

## 5. Storage & Rendering Architecture

### 5.1 Storage Inventory
- **Cloudinary**: Configured via `cloudinary@^2.5.0` (`apps/web/package.json:56`, `apps/web/app/api/cloudinary-upload/route.ts`).
- **Google Drive**: Configured via `googleapis@^173.0.0` (`apps/web/app/api/drive/*`).
- **Backblaze B2**: Semantic image reference resolution for quiz question backgrounds.
- **Local Filesystem Storage**:
  - `data/renders/`: Local render output directory.
  - `data/cas_storage/`: Content-addressed storage for physical verification.
  - `.factoryos_render_cache/`: Checkpoint store for render intents.

### 5.2 Rendering Execution Split
- **Control Plane (`apps/web`)**:
  - Validates requests, reserves treasury quotas, generates scripts via LLM router, assembles ProductionSpec and RenderIntent, writes canonical job manifest to Firestore, and returns HTTP 200 `{ status: "queued" }`.
- **Execution Worker (`services/rendering-engine`)**:
  - Polls `/api/rendering/claim` with `workerPool: "basic-fastapi" | "github-actions"`.
  - Executes `python services/rendering-engine/scripts/create_short.py "$MANIFEST"`.
  - Uses Linux-native FFmpeg, Pillow, and TTS engines on dedicated compute.
  - **Contract Invariant**: Rendering **never** runs inside the web request lifecycle.

---

## 6. Build & CI Configuration Audit

- **Root `package.json`**:
  ```json
  "build": "npm --prefix apps/web install && npm --prefix apps/web run build",
  "start": "npm --prefix apps/web start"
  ```
- **Apps Web `next.config.mjs`**:
  - Externalized packages: `sqlite3`, `better-sqlite3`, `@xenova/transformers`.
  - Output file tracing excludes all native `.node`, C/C++ source, `.db`, and media files.
- **Render Deployment Manifests**:
  - `apps/web/.env.render.production` (Environment configuration for Render).
  - `.github/workflows/render-keepalive.yml` (Cron ping preventing Render free-tier idle spin-down).
- **GitHub Actions Workflows**:
  - `factoryos-render-worker.yml`: Automated queue pump polling `/api/rendering/claim`.
  - `factoryos-basic-render.yml`: Per-job execution of `create_short.py`.

