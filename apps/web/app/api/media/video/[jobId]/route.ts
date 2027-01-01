import { NextResponse } from "next/server";
import path from "path";
import fs from "fs";
import { TempManager } from "@/lib/core/TempManager";
import { verifySession } from "@/lib/auth/auth";
import { isAdminUser } from "@/lib/auth/roles";
import { readJobManifest } from "@/lib/jobs-history";

async function getVideoPath(jobId: string): Promise<string | null> {
  const root = process.cwd();
  
  // 1. Check our standard dynamic workflow engine output location first
  const tempPath = path.join(TempManager.getTempDir(jobId), "final_video.mp4");
  if (fs.existsSync(tempPath)) return tempPath;

  // 1b. Check materialized Go control-plane renders (approved F07 boundary)
  const materializedPaths = [
    path.join(/*turbopackIgnore: true*/ root, "data", "renders", jobId, "out.mp4"),
    path.join(/*turbopackIgnore: true*/ root, "apps", "web", "data", "renders", jobId, "out.mp4"),
  ];
  for (const mp of materializedPaths) {
    if (fs.existsSync(mp)) return mp;
  }

  // 2. Check local engine directories
  const baseDir1 = path.join(/*turbopackIgnore: true*/ root, "generated", "local-ai", "output", jobId);
  const baseDir2 = path.join(/*turbopackIgnore: true*/ root, "local-ai", "output", jobId);

  const checkDirs = [baseDir1, baseDir2];

  for (const baseDir of checkDirs) {
    const finalMp4 = path.join(/*turbopackIgnore: true*/ baseDir, "final.mp4");
    if (fs.existsSync(finalMp4)) return finalMp4;

    const possible = ["final/final.mp4", "outputs/final/final.mp4", "output/final.mp4"];
    for (const rel of possible) {
      const p = path.join(/*turbopackIgnore: true*/ baseDir, rel);
      if (fs.existsSync(p)) return p;
    }
  }

  // 3. Check authoritative Job Manifest (FactoryOS & Compute Fabric renders)
  try {
    const { readJobManifest } = await import("@/lib/jobs-history");
    const manifest = await readJobManifest(jobId);
    if (manifest?.localVideoPath && fs.existsSync(manifest.localVideoPath)) {
      return manifest.localVideoPath;
    }
    if (manifest?.videoUrl && !manifest.videoUrl.startsWith("http") && !manifest.videoUrl.startsWith("/api") && fs.existsSync(manifest.videoUrl)) {
      return manifest.videoUrl;
    }
    if (manifest?.artifactSha256) {
      const shard = manifest.artifactSha256.substring(0, 2);
      const possibleCas = [
        path.join(/*turbopackIgnore: true*/ root, "data", "cas_storage", shard, `${manifest.artifactSha256}.mp4`),
        path.join(/*turbopackIgnore: true*/ root, "data", "cas_storage", shard, manifest.artifactSha256),
        path.join(/*turbopackIgnore: true*/ root, "apps", "web", "data", "cas_storage", shard, `${manifest.artifactSha256}.mp4`),
      ];
      for (const p of possibleCas) {
        if (fs.existsSync(/*turbopackIgnore: true*/ p)) return p;
      }
    }
  } catch {}

  // 4. Check CAS storage directly by hash
  const cleanHash = jobId.replace(/^cas_/, "");
  if (/^[a-f0-9]{64}$/i.test(cleanHash)) {
    const shard = cleanHash.substring(0, 2);
    const possibleCas = [
      path.join(/*turbopackIgnore: true*/ root, "data", "cas_storage", shard, `${cleanHash}.mp4`),
      path.join(/*turbopackIgnore: true*/ root, "data", "cas_storage", shard, cleanHash),
      path.join(/*turbopackIgnore: true*/ root, "apps", "web", "data", "cas_storage", shard, `${cleanHash}.mp4`),
    ];
    for (const p of possibleCas) {
      if (fs.existsSync(/*turbopackIgnore: true*/ p)) return p;
    }
  }

  // 5. Check FactoryOS render cache checkpoints
  try {
    const checkpointDirs = [
      path.join(/*turbopackIgnore: true*/ root, ".factoryos_render_cache", "checkpoints"),
      path.join(/*turbopackIgnore: true*/ root, "apps", "web", ".factoryos_render_cache", "checkpoints"),
    ];
    for (const cpDir of checkpointDirs) {
      if (fs.existsSync(/*turbopackIgnore: true*/ cpDir)) {
        const files = fs.readdirSync(/*turbopackIgnore: true*/ cpDir);
        const matching = files.find(f => f.includes(jobId) && f.endsWith(".json"));
        if (matching) {
          const cpData = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ cpDir, matching), "utf-8"));
          if (cpData.output_path && fs.existsSync(/*turbopackIgnore: true*/ cpData.output_path)) {
            return cpData.output_path;
          }
        }
      }
    }
  } catch {}

  return null;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await params;
  if (!jobId) return NextResponse.json({ error: "Missing jobId" }, { status: 400 });

  let user: any;
  try {
    ({ user } = await verifySession(_req));
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Unauthorized" },
      { status: err?.status || 401 },
    );
  }

  const manifest = await readJobManifest(jobId).catch(() => null);
  if (manifest && !isAdminUser(user.role) && manifest.userId && manifest.userId !== user.uid) {
    return NextResponse.json(
      { error: "Forbidden: You do not have permission to access this video." },
      { status: 403 },
    );
  }
  if (!manifest && !isAdminUser(user.role)) {
    return NextResponse.json(
      { error: "Video not found", jobId },
      { status: 404 },
    );
  }

  const videoPath = await getVideoPath(jobId);
  if (!videoPath || !fs.existsSync(/*turbopackIgnore: true*/ videoPath)) {
    try {
      const { readJobManifest } = await import("@/lib/jobs-history");
      const manifest = await readJobManifest(jobId);
      const resolvedSha = manifest?.artifactSha256 || (manifest as any)?.sha256;
      const casUri =
        manifest?.localVideoPath &&
        (manifest.localVideoPath.startsWith("s3://") || manifest.localVideoPath.startsWith("cas://"))
          ? manifest.localVideoPath
          : manifest?.videoUrl &&
              (manifest.videoUrl.startsWith("s3://") || manifest.videoUrl.startsWith("cas://"))
            ? manifest.videoUrl
            : resolvedSha
              ? `s3://${process.env.B2_BUCKET_NAME || "botkeep-storage"}/cas/${resolvedSha.substring(0, 2)}/${resolvedSha}.mp4`
              : undefined;
      if (casUri) {
        const { S3CasDriver } = await import("@/factoryos/core/compute/cas/S3CasDriver");
        const driver = new S3CasDriver();
        const { key } = driver.parseUri(
          casUri.startsWith("s3://")
            ? casUri
            : `s3://${process.env.B2_BUCKET_NAME || "botkeep-storage"}/${casUri.replace(/^cas:\/\//, "")}`,
        );
        const presigned = driver.getPresignedUrl("GET", key, 300);
        if (process.env.VERCEL === "1") {
          const exists = await driver.headObject(key);
          if (!exists) {
            console.warn(`[MediaVideo] B2 key missing on HEAD for ${jobId}: ${key}; skipping redirect`);
          } else {
            return NextResponse.redirect(presigned, {
              status: 307,
              headers: { "Cache-Control": "private, no-store" },
            });
          }
        } else {
          const rangeHeader = _req.headers.get("range");
          const upstream = await fetch(
            presigned,
            rangeHeader ? { headers: { Range: rangeHeader } } : undefined,
          );
          if ((upstream.ok || upstream.status === 206) && upstream.body) {
            const headers: Record<string, string> = {
              "Content-Type": "video/mp4",
              "Content-Disposition": "inline",
              "Accept-Ranges": "bytes",
              "Cache-Control": rangeHeader ? "no-cache" : "public, max-age=0, must-revalidate",
            };
            const len = upstream.headers.get("content-length");
            if (len) headers["Content-Length"] = len;
            const contentRange = upstream.headers.get("content-range");
            if (contentRange) headers["Content-Range"] = contentRange;
            return new NextResponse(upstream.body as any, {
              status: upstream.status === 206 ? 206 : 200,
              headers,
            });
          }
          console.warn(`[MediaVideo] B2/S3 upstream failed for ${jobId}: status=${upstream.status}`);
        }
      } else {
        console.warn(`[MediaVideo] No casUri for ${jobId}: manifestFound=${!!manifest}`);
      }
      if ((manifest as any)?.cloudinaryUrl) {
        return NextResponse.redirect((manifest as any).cloudinaryUrl, 302);
      }
    } catch (err: any) {
      console.warn(`[MediaVideo] S3/B2 fallback failed for ${jobId}:`, err?.message || err);
    }

    // Fallback: proxy Range request to orchestrator (box1) when local/B2 CAS misses
    const orchestratorUrl = (process.env.ORCHESTRATOR_URL || "").trim().replace(/\/+$/, "");
    if (orchestratorUrl) {
      try {
        const proxyHeaders: Record<string, string> = {};
        const rangeHeader = _req.headers.get("range");
        if (rangeHeader) proxyHeaders["Range"] = rangeHeader;
        const internalSecret = (process.env.INTERNAL_API_SECRET_KEY || "").trim();
        if (internalSecret) {
          proxyHeaders["Authorization"] = `Bearer ${internalSecret}`;
        } else {
          const cookieHeader = _req.headers.get("cookie");
          if (cookieHeader) proxyHeaders["Cookie"] = cookieHeader;
        }
        const upstream = await fetch(`${orchestratorUrl}/api/media/video/${encodeURIComponent(jobId)}`, {
          headers: proxyHeaders,
        });
        if ((upstream.ok || upstream.status === 206) && upstream.body) {
          const headers: Record<string, string> = {
            "Content-Type": upstream.headers.get("content-type") || "video/mp4",
            "Content-Disposition": "inline",
            "Accept-Ranges": "bytes",
            "Cache-Control": rangeHeader ? "no-cache" : "public, max-age=0, must-revalidate",
          };
          const len = upstream.headers.get("content-length");
          if (len) headers["Content-Length"] = len;
          const contentRange = upstream.headers.get("content-range");
          if (contentRange) headers["Content-Range"] = contentRange;
          return new NextResponse(upstream.body as any, {
            status: upstream.status === 206 ? 206 : 200,
            headers,
          });
        }
        console.warn(`[MediaVideo] Orchestrator proxy failed for ${jobId}: status=${upstream.status}`);
      } catch (proxyErr: any) {
        console.warn(`[MediaVideo] Orchestrator proxy error for ${jobId}:`, proxyErr?.message || proxyErr);
      }
    }

    return NextResponse.json(
      { error: "Video not found", jobId },
      { status: 404 }
    );
  }

  const stat = fs.statSync(/*turbopackIgnore: true*/ videoPath);
  const contentType = "video/mp4";

  const range = _req.headers.get("range");
  if (!range) {
    const fileStream = fs.createReadStream(/*turbopackIgnore: true*/ videoPath);
    return new NextResponse(fileStream as any, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(stat.size),
        "Content-Disposition": "inline",
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=0, must-revalidate",
      },
    });
  }

  const parts = range.replace(/bytes=/, "").split("-");
  const start = parseInt(parts[0], 10);
  const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;

  if (start >= stat.size || end >= stat.size) {
    return new NextResponse(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${stat.size}`,
      },
    });
  }

  const chunksize = (end - start) + 1;
  const fileStream = fs.createReadStream(/*turbopackIgnore: true*/ videoPath, { start, end });

  return new NextResponse(fileStream as any, {
    status: 206,
    headers: {
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": String(chunksize),
      "Content-Type": contentType,
      "Content-Disposition": "inline",
      "Cache-Control": "no-cache",
    },
  });
}

