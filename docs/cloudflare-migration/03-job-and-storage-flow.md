# ShortForge Job Orchestration & Storage Flow Architecture (Phase 0)

**Date**: 2026-11-13  
**Auditor**: Antigravity Platform Engineering & Migration Lead  
**Scope**: End-to-end execution lifecycle, lease-fencing contracts, compute distribution, and storage strategy.

---

## 1. Canonical Job & Render Pipeline Lifecycle

The ShortForge generation pipeline strictly separates the **Control Plane** (request ingress, script synthesis, manifest compilation) from the **Execution Plane** (Linux FFmpeg/TTS rendering).

```
[User / Browser]
       │
       ▼ (1) POST /api/generate-video
[Cloudflare Worker / Control Plane]
       │  - Validates request payload & user session
       │  - Checks & reserves quota in Firestore
       │  - Invokes IntelligentRouter (Gemini / Groq) for script & quiz generation
       │  - Compiles ProductionSpec & RenderIntent
       │  - Saves manifest to Firestore `videos/${jobId}` with status="queued"
       │  - (Optional) Publishes lightweight notification to Cloudflare Queue
       │  - Returns HTTP 200 { jobId, status: "queued", authority: "factoryos" }
       │
       ▼ (2) Polling / Queue Notification Sweep
[InstaBox / Worker Fleet (Docker / Python 3.11)]
       │  - Calls POST /api/rendering/claim (with x-worker-secret)
       │  - Atomically claims pending job in Firestore transaction
       │  - Increments fencingToken and sets status="processing", leaseExpiresAt
       │  - Runs services/rendering-engine/scripts/create_short.py "$MANIFEST"
       │      ├─ TTS Audio Synthesis (Edge-TTS / Google)
       │      ├─ Background Image Staging (Backblaze B2 / local cache)
       │      ├─ Pillow visual composition & frame rendering
       │      └─ FFmpeg video encoding (1080x1920, 30fps, H.264/AAC)
       │  - Runs F07 Verifier: ffprobe inspects byteLength, resolution, duration, audio decodability
       │  - Computes physical SHA-256 hash of final MP4
       │  - Directly uploads MP4 to configured storage (Cloudinary / Google Drive / R2 presigned)
       │
       ▼ (3) Authoritative Callback
[Cloudflare Worker / Callback Handler]
       │  - POST /api/rendering/callback receives completion receipt
       │  - Verifies executionToken and checks fencingToken >= active lease token
       │  - Updates Firestore `videos/${jobId}` with status="completed", videoUrl, sha256
       │  - Releases / settles treasury quota reservations
       │
       ▼ (4) Status Polling / Notification
[User / Browser]
       └─ GET /api/job-status/${jobId} returns completed MP4 URL for playback
```

---

## 2. Lease-Fencing & Concurrency Contracts

To prevent double-renders, zombie worker collisions, and split-brain states:

| Contract Component | Implementation in Repository | Operational Rule |
|---|---|---|
| **Atomic Claim** | `apps/web/app/api/rendering/claim/route.ts:57` | Runs Firestore transaction over `videos` collection where `status == "queued"`. Exactly one worker acquires the claim. |
| **Lease Duration** | `STALE_JOB_LEASE_MS = 15 * 60 * 1000` (15 minutes) | If a worker crashes, the lease expires after 15 minutes, allowing automated recovery sweep to reassign the job. |
| **Fencing Token** | Monotonically increasing integer attached to the claim | Stale worker callbacks with an outdated fencing token are strictly rejected with HTTP 409 Conflict. |
| **Worker Heartbeat** | `POST /api/render-workers/heartbeat` | Live workers refresh active lease timestamps every 30 seconds during long renders. |
| **Execution Token** | 32-byte crypto hex string (`apps/web/app/api/generate-video/route.ts:646`) | Must match constant-time comparison in `/api/rendering/callback` before any state transition to `completed`. |

---

## 3. Physical Code Paths Invoking Native Engines

Native binaries (`ffmpeg`, `ffprobe`, `python3`, `chromium`) run **exclusively on Linux compute nodes** (InstaBox / Codespace / GitHub Actions):

1. **FFmpeg Video Assembler**:
   - `services/rendering-engine/scripts/create_short.py:270-350`
   - Spawns `ffmpeg -y -f image2 -framerate 30 ... -c:v libx264 -pix_fmt yuv420p ... output.mp4`.
2. **Audio Synthesis (TTS)**:
   - `services/rendering-engine/scripts/create_short.py:120-180`
   - Spawns `edge-tts --voice ... --text ... --write-media ...`.
3. **F07 Physical Artifact Verification**:
   - `apps/web/factoryos/core/fabric/verification/RenderArtifactVerifier.ts:70-130`
   - Executes `ffprobe -v quiet -print_format json -show_format -show_streams <path>` to verify real bytes, non-zero duration, valid video/audio streams, and compute SHA-256.
4. **Local Render Daemon**:
   - `services/rendering-engine/basic_render_worker.py:277`
   - Manages asynchronous job execution and local prompt-hash caching.

---

## 4. Local Filesystem State Audit

| Local Path | Purpose | Fate in Cloudflare Architecture |
|---|---|---|
| `data/renders/` | Render output files in local dev | **Externalized**. Rendered videos upload directly from InstaBox to Cloudinary, Google Drive, or R2. Never saved on Workers. |
| `data/cas_storage/` | Content-Addressed Store | **Externalized**. Artifact SHA-256 proofs stored in Firestore; binary blobs stored in R2 or cloud storage. |
| `data/auth.db` | Better Auth SQLite database | **Retire**. Orphaned prototype database; replaced by Firestore `users` & `admins`. |
| `data/queues.db` | Local SQLite job queue | **Externalized**. Migrates to Cloudflare Queues notification transport + Firestore state. |
| `.factoryos_render_cache/` | Checkpoint render intents | Stays on InstaBox local volume for render cache hits. |

---

## 5. Storage Provider Evaluation (Zero-Bill Policy)

| Provider | Current Status in Codebase | Cloudflare Migration Strategy |
|---|---|---|
| **Cloudinary** | Fully implemented (`apps/web/app/api/cloudinary-upload/route.ts`) | **Preserve as active fallback**. Free tier provides 25 monthly credits (approx. 25,000 transformations / 25 GB storage). |
| **Google Drive** | Fully implemented (`apps/web/lib/drive/DriveConnectionManager.ts`) | **Preserve as active user delivery channel**. Saves videos to the creator's personal Drive via OAuth2. |
| **Backblaze B2** | Semantic quiz backgrounds | **Preserve**. Read-only image retrieval for quiz backgrounds. |
| **Cloudflare R2** | Architecture target | **Gated by Account Eligibility**: R2 offers 10 GB/month Standard storage, 1M Class A operations, 10M Class B operations, and zero egress fees on the free allowance. However, Cloudflare requires an account R2 checkout. If checkout requires adding a credit card / payment method, mark `BLOCKED_BY_BILLING_POLICY` and retain Cloudinary + Google Drive. |
| **Cloudflare Images** | Transformation service | **Transformations only**. Free transformations of external source URLs up to quota; hosted storage is a paid feature and prohibited under the ₹0 policy. |

