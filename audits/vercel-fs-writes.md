# Vercel route audit — filesystem writes (P1.5 requirement 5)

Scope: every filesystem write reachable from a `app/api/**/route.ts` handler.
Vercel task filesystems are read-only except `os.tmpdir()` (`/tmp`), and `/tmp` is
per-instance and discarded at the end of the invocation.

| Route | Write | Verdict |
|---|---|---|
| `api/generate-video` | none (Firestore manifest + `enqueueMission`) | OK — admission is now pure state |
| `api/missions/intake` | none | OK — runs on the orchestrator, not on Vercel |
| `api/rendering/instabox/upload` | staged upload file | **fixed**: staged under `os.tmpdir()`; the durable copy is the CAS object written by `ContentAddressedStore` |
| `api/rendering/instabox/callback` | reads + unlinks a CAS-local artifact | Orchestrator/worker host only; not part of the Vercel request path |
| `api/rendering/callback` | unlinks CAS-local artifacts | same |
| `api/templates/import-pack` | temp zip | OK — already `os.tmpdir()` |
| `api/templates` | `data/custom-templates.json` (read + write) | **open**: custom templates do not survive a Vercel deploy; needs a Firestore collection plus a one-time migration. Not on the Create Video path — tracked separately |

Every other write found in `apps/web` belongs to the render engine, the floors,
or the CAS, all of which run on the orchestrator (box1) where the filesystem is
writable.

Residual risk: a worker or floor that calls a Vercel route expecting a local
artifact path will fail closed (the read returns nothing), which is the correct
behaviour — artifacts must be addressed through the CAS, never a path.
