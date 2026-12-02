# ShortForge Runtime Compatibility Matrix (Phase 0)

**Date**: 2026-11-13  
**Auditor**: Antigravity Platform Engineering & Migration Lead  
**Classification States**: `CLOUDFLARE_READY` | `NEEDS_ADAPTER` | `INSTABOX_ONLY` | `UNKNOWN`

---

## 1. Classification Overview

| State | Definition | Architectural Destination |
|---|---|---|
| **`CLOUDFLARE_READY`** | Runs natively in Cloudflare Workers isolate using Web Platform standards or `nodejs_compat`. | Cloudflare Workers Edge |
| **`NEEDS_ADAPTER`** | Needs minor interface wrapper, REST client adaptation, or in-memory fallback. | Cloudflare Workers Edge (via Adapter) |
| **`INSTABOX_ONLY`** | Requires Linux OS, native binaries, child process spawning, GPU, or FFmpeg/Python. | InstaBox Distributed Compute Fleet |
| **`UNKNOWN`** | Ambiguous runtime dependency requiring experimental verification. | Quarantined / Pending Probe |

---

## 2. Full Component & Module Matrix

### 2.1 Core Framework & Routing Layer

| Component / Path | Current Tech / Dependency | Evidence | Classification | Migration Action & Boundary |
|---|---|---|---|---|
| **Next.js App Router** | Next.js `16.2.12`, React `19.2.4` | `apps/web/package.json:59,62` | `CLOUDFLARE_READY` | Build via `vinext` for Workers Edge SSR/SSG. |
| **Middleware & Routing Proxy** | `apps/web/middleware.ts` | `apps/web/middleware.ts:32-80` | `CLOUDFLARE_READY` | Session token validation already uses edge-safe Base64URL parsing and Web Crypto without Node addons. |
| **Edge Crypto & Session Engine** | HMAC-SHA256 (`jwt-session.ts`) | `apps/web/lib/auth/jwt-session.ts:34,49` | `CLOUDFLARE_READY` | Fully supported in Workers via `nodejs_compat` (`crypto.createHmac`) or standard `crypto.subtle`. |
| **Image Optimization** | Unoptimized mode | `apps/web/next.config.mjs:9` | `CLOUDFLARE_READY` | `images.unoptimized = true` avoids any dependency on native `sharp` at edge. Cloudflare CDN caches public assets. |
| **Dynamic Model Routing** | `IntelligentRouterClass` | `apps/web/ai/intelligent-router.ts:41` | `CLOUDFLARE_READY` | Pure TypeScript AI model routing and scoring over HTTP fetch (Gemini, Groq, Pollinations). |
| **Treasury Runtime Ledger** | In-Memory Fallback Ledger | `apps/web/factoryos/core/treasury/TreasuryRuntime.ts:16` | `CLOUDFLARE_READY` | In-memory atomic ledger operates without MongoDB on stateless containers. |
| **SSE Event Stream** | `/api/factory-state/sse` | `apps/web/app/api/factory-state/sse/route.ts:1` | `CLOUDFLARE_READY` | Native `ReadableStream` over HTTP response; fully compatible with Cloudflare Workers streaming. |

---

### 2.2 Authentication & State Storage Layer

| Component / Path | Current Tech / Dependency | Evidence | Classification | Migration Action & Boundary |
|---|---|---|---|---|
| **Session Verification Bridge** | `apps/web/lib/auth/auth.ts` | `apps/web/lib/auth/auth.ts:18` | `CLOUDFLARE_READY` | Session verification via `__session` cookie and `INTERNAL_API_SECRET_KEY` works seamlessly on Workers. |
| **Firebase Admin SDK** | `firebase-admin@^13.0.2` | `apps/web/lib/firebase-admin.ts:1` | `NEEDS_ADAPTER` | The monolithic `firebase-admin` gRPC transport cannot run cleanly on Workers. **Action**: Implement lightweight Firestore REST adapter using Google Cloud OAuth2 service account tokens or Firebase ID tokens for document CRUD. |
| **Better Auth Prototype** | `better-auth@^1.7.1` + `better-sqlite3` | `apps/web/lib/auth.ts:2,41` | `NEEDS_ADAPTER` (Propose Retirement) | Isolated exclusively to `apps/web/app/api/auth/[...all]/route.ts`. Zero application UI components or active routes consume it. Can be cleanly retired or isolated to avoid `better-sqlite3` native C++ compile crash. |
| **SQLite Queue & DB** | `better-sqlite3` (`queues.db`, `benchmark.db`) | `apps/web/lib/safe-sqlite.ts:13` | `NEEDS_ADAPTER` | Isolate edge persistence to Firestore REST. Queue notifications transition to Cloudflare Queues; render worker queue moves to InstaBox daemon. |
| **MongoDB Context Fabric** | `mongodb@^7.5.0` | `apps/web/factoryos/core/database/MongoDBClient.ts:1` | `CLOUDFLARE_READY` (via Memory fallback) | FactoryOS already defaults to in-memory fallback when `FACTORYOS_MONGO_URI` is unset. |

---

### 2.3 Compute, Media & Rendering Engine Layer

| Component / Path | Current Tech / Dependency | Evidence | Classification | Migration Action & Boundary |
|---|---|---|---|---|
| **Video Generation Dispatch** | `POST /api/generate-video` | `apps/web/app/api/generate-video/route.ts:419` | `CLOUDFLARE_READY` | Edge route compiles `ProductionSpec` and `RenderIntent`, saves manifest to Firestore, and returns HTTP 200 `{ status: "queued" }`. Long-running execution is asynchronous. |
| **Job Status Ingress** | `GET /api/job-status/[id]` | `apps/web/app/api/job-status/[id]/route.ts:8` | `CLOUDFLARE_READY` | Read-only polling against Firestore manifest; returns progress and video URL. Fully edge compatible. |
| **Worker Queue Claim API** | `POST /api/rendering/claim` | `apps/web/app/api/rendering/claim/route.ts:18` | `CLOUDFLARE_READY` | Authenticates worker secret and atomically claims `status: "queued"` job from Firestore. |
| **Render Completion Callback** | `POST /api/rendering/callback` | `apps/web/app/api/rendering/callback/route.ts:1` | `CLOUDFLARE_READY` | Validates execution token, updates Firestore manifest with `status: "completed"`, video URL, and artifact SHA-256. |
| **Python Render Engine** | `create_short.py` (Pillow, FFmpeg, TTS) | `services/rendering-engine/scripts/create_short.py` | `INSTABOX_ONLY` | **Strictly Linux compute execution**. Must run on InstaBox nodes via Docker or native daemon. Workers never attempts FFmpeg execution. |
| **Basic Render Worker Daemon** | `basic_render_worker.py` (asyncio) | `services/rendering-engine/basic_render_worker.py:54` | `INSTABOX_ONLY` | Long-running background daemon managing FFmpeg subprocesses and local prompt-hash cache. |
| **F07 Physical Artifact Verifier** | `ffprobe` + SHA-256 binary validation | `apps/web/factoryos/core/fabric/verification/RenderArtifactVerifier.ts:1` | `INSTABOX_ONLY` | Physical media verification (frame accuracy, audio decodability, duration checks) requires `ffprobe` on InstaBox. |
| **Local Render Adapter** | `child_process.spawn` | `apps/web/factoryos/core/render/LocalRenderAdapter.ts:246` | `INSTABOX_ONLY` | Local process invocation adapter for dev/InstaBox environments. |
| **Media Scratch Disk** | `data/renders/`, `data/cas_storage/` | `apps/web/factoryos/core/fabric/RenderFabric.ts:238` | `INSTABOX_ONLY` | Ephemeral scratch storage during render assembly belongs strictly on InstaBox local storage. |

---

### 2.4 Storage & Media Delivery Layer

| Component / Path | Current Tech / Dependency | Evidence | Classification | Migration Action & Boundary |
|---|---|---|---|---|
| **Cloudinary Adapter** | `cloudinary@^2.5.0` | `apps/web/app/api/cloudinary-upload/route.ts` | `CLOUDFLARE_READY` | Retain during migration. REST API-based; operates cleanly from Workers. |
| **Google Drive Adapter** | `googleapis@^173.0.0` | `apps/web/app/api/drive/*` | `CLOUDFLARE_READY` | Retain during migration. Uses standard OAuth2 HTTP client. |
| **Cloudflare R2 Object Storage** | S3-Compatible API | `docs/migration/ShortForge_Render_to_Cloudflare_Migration_Report.docx:36` | `NEEDS_ADAPTER` (Policy Gated) | Add behind storage-provider interface. Activation requires checking account R2 subscription eligibility under ₹0 hard policy. Direct client/worker presigned URLs only; no proxying media bytes through Workers. |
| **Media Stream Delivery** | `/api/media/video/[jobId]` | `apps/web/app/api/media/video/[jobId]/route.ts:1` | `NEEDS_ADAPTER` | Currently serves from local filesystem `data/renders/`. In Cloudflare architecture, redirects to Cloudinary, Google Drive, or R2 public/presigned URL. |

