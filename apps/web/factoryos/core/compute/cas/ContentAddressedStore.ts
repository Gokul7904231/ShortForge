/**
 * FactoryOS Content-Addressed Store (CAS) & Artifact Digest Registry
 *
 * Implements durable, content-addressed artifact indexing and physical integrity
 * validation for distributed compute jobs (Section 8).
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { ArtifactRef, ArtifactBundle } from "../contracts/ComputeContracts";
import { S3CasDriver } from "./S3CasDriver";

const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export class ContentAddressedStore {
  private static instance: ContentAddressedStore | null = null;
  private storageDir: string;
  private index: Map<string, ArtifactRef> = new Map();
  private s3Driver: S3CasDriver | null = null;

  private getS3Driver(): S3CasDriver | null {
    if ((process.env.CAS_DRIVER || "").trim().toLowerCase() !== "s3") {
      return null;
    }
    if (!this.s3Driver) {
      this.s3Driver = new S3CasDriver();
    }
    return this.s3Driver;
  }

  public constructor(customDir?: string) {
    const isReadOnlyVercel = Boolean(process.env.VERCEL) || process.cwd().startsWith("/var/task");
    this.storageDir =
      customDir ||
      (isReadOnlyVercel
        ? path.join(os.tmpdir(), "shortforge", "cas_storage")
        : path.resolve(process.cwd(), "data", "cas_storage"));
    if (!fs.existsSync(this.storageDir)) {
      fs.mkdirSync(this.storageDir, { recursive: true });
    }
    this.rebuildIndex();
  }

  public static getInstance(customDir?: string): ContentAddressedStore {
    const globalKey = Symbol.for("factoryos.compute.cas");
    const globalObj = globalThis as unknown as { [key: symbol]: ContentAddressedStore };
    if (!globalObj[globalKey] || (customDir && globalObj[globalKey].storageDir !== customDir)) {
      globalObj[globalKey] = new ContentAddressedStore(customDir);
    }
    return globalObj[globalKey];
  }

  public static resetInstanceForTesting(customDir?: string): ContentAddressedStore {
    const globalKey = Symbol.for("factoryos.compute.cas");
    const globalObj = globalThis as unknown as { [key: symbol]: ContentAddressedStore };
    globalObj[globalKey] = new ContentAddressedStore(customDir);
    return globalObj[globalKey];
  }

  public getStorageDir(): string {
    return this.storageDir;
  }

  /**
   * Rebuilds in-memory index from physical disk truth on startup/restart
   */
  public rebuildIndex(): void {
    this.index.clear();
    if (!fs.existsSync(this.storageDir)) return;

    try {
      const shards = fs.readdirSync(this.storageDir);
      for (const shard of shards) {
        const shardDir = path.join(this.storageDir, shard);
        if (!fs.statSync(shardDir).isDirectory()) continue;
        const files = fs.readdirSync(shardDir);
        for (const file of files) {
          if (file.endsWith(".tmp")) continue;
          const fullPath = path.join(shardDir, file);
          const stat = fs.statSync(fullPath);
          const ext = path.extname(file);
          const sha256 = path.basename(file, ext);
          if (sha256.length === 64) {
            this.index.set(sha256, {
              artifactId: `cas_${sha256.substring(0, 16)}`,
              role: "recovered_artifact",
              sha256,
              byteLength: stat.size,
              mimeType: ext === ".mp4" ? "video/mp4" : "application/octet-stream",
              uri: fullPath,
              metadata: {
                originalFilename: file,
                storedAt: stat.birthtime.toISOString(),
                recoveredOnStartup: true,
              },
            });
          }
        }
      }
    } catch {
      // Non-blocking reconstruction
    }
  }

  /**
   * Computes SHA-256 digest of a file on disk
   */
  public static async computeFileSha256(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash("sha256");
      const stream = fs.createReadStream(filePath);
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("end", () => resolve(hash.digest("hex")));
      stream.on("error", (err) => reject(err));
    });
  }

  /**
   * Stores a file in the CAS by its SHA-256 hash with atomic writes.
   */
  public async putFile(
    filePath: string,
    role: string,
    mimeType: string = "application/octet-stream",
    metadata?: Record<string, any>
  ): Promise<ArtifactRef> {
    if (!fs.existsSync(filePath)) {
      throw new Error(`[CAS] File does not exist: ${filePath}`);
    }

    const stat = fs.statSync(filePath);
    if (stat.size === 0) {
      throw new Error(`[CAS] Refusing to store empty 0-byte file: ${filePath}`);
    }
    const sha256 = await ContentAddressedStore.computeFileSha256(filePath);
    if (sha256 === EMPTY_SHA256) {
      throw new Error(`[CAS] Refusing to store empty SHA-256 artifact: ${filePath}`);
    }
    const ext = path.extname(filePath);

    const s3 = this.getS3Driver();
    if (s3) {
      const s3Uri = await s3.putFile(filePath, sha256, ext, mimeType);
      const ref: ArtifactRef = {
        artifactId: `cas_${sha256.substring(0, 16)}`,
        role,
        sha256,
        byteLength: stat.size,
        mimeType,
        uri: s3Uri,
        metadata: {
          originalFilename: path.basename(filePath),
          storedAt: new Date().toISOString(),
          driver: "s3",
          ...(metadata || {}),
        },
      };
      this.index.set(sha256, ref);
      return ref;
    }

    // Two-level prefix sharding: e.g. data/cas_storage/ab/c123...
    const shard = sha256.substring(0, 2);
    const shardDir = path.join(this.storageDir, shard);
    if (!fs.existsSync(shardDir)) {
      fs.mkdirSync(shardDir, { recursive: true });
    }

    const targetFile = path.join(shardDir, `${sha256}${ext}`);

    // Atomic write via temp file
    if (!fs.existsSync(targetFile)) {
      const tmpFile = path.join(shardDir, `${sha256}.tmp.${Date.now()}`);
      fs.copyFileSync(filePath, tmpFile);
      fs.renameSync(tmpFile, targetFile);
    } else {
      // Verify existing file integrity; if tampered, replace atomically
      const existingSha = await ContentAddressedStore.computeFileSha256(targetFile);
      if (existingSha !== sha256) {
        const tmpFile = path.join(shardDir, `${sha256}.tmp.${Date.now()}`);
        fs.copyFileSync(filePath, tmpFile);
        fs.renameSync(tmpFile, targetFile);
      }
    }

    const ref: ArtifactRef = {
      artifactId: `cas_${sha256.substring(0, 16)}`,
      role,
      sha256,
      byteLength: stat.size,
      mimeType,
      uri: targetFile,
      metadata: {
        originalFilename: path.basename(filePath),
        storedAt: new Date().toISOString(),
        ...(metadata || {}),
      },
    };

    this.index.set(sha256, ref);
    return ref;
  }

  /**
   * Verifies that an artifact reference matches physical truth.
   */
  public async verifyArtifactIntegrity(ref: ArtifactRef): Promise<{ valid: boolean; actualSha256?: string; error?: string }> {
    if (ref.uri && ref.uri.startsWith("s3://")) {
      const s3 = this.s3Driver || new S3CasDriver();
      return s3.verifyUriIntegrity(ref.uri, ref.sha256);
    }

    if (!ref.uri || !fs.existsSync(ref.uri)) {
      return { valid: false, error: `Physical file missing at ${ref.uri}` };
    }

    const stat = fs.statSync(ref.uri);
    if (stat.size === 0 || ref.sha256 === EMPTY_SHA256) {
      return { valid: false, error: `Empty 0-byte artifact rejected at ${ref.uri}` };
    }

    const actualSha = await ContentAddressedStore.computeFileSha256(ref.uri);
    if (actualSha === EMPTY_SHA256) {
      return { valid: false, actualSha256: actualSha, error: `Empty SHA-256 digest rejected` };
    }
    if (actualSha !== ref.sha256) {
      return {
        valid: false,
        actualSha256: actualSha,
        error: `Digest mismatch! Expected ${ref.sha256}, calculated ${actualSha}`,
      };
    }

    return { valid: true, actualSha256: actualSha };
  }

  public getPresignedUrl(method: "GET" | "PUT", key: string, expiresSeconds = 300): string {
    const s3 = this.getS3Driver() || new S3CasDriver();
    return s3.getPresignedUrl(method, key, expiresSeconds);
  }

  /**
   * Retrieves an artifact by its SHA-256 hash.
   */
  public getByHash(sha256: string): ArtifactRef | undefined {
    return this.index.get(sha256);
  }

  public async get(sha256: string): Promise<ArtifactRef | undefined> {
    return this.getByHash(sha256);
  }

  public async has(sha256: string): Promise<boolean> {
    return this.index.has(sha256);
  }

  public async verify(ref: ArtifactRef): Promise<boolean> {
    const res = await this.verifyArtifactIntegrity(ref);
    return res.valid;
  }

  /**
   * Creates an immutable ArtifactBundle from a list of artifact references.
   */
  public createBundle(bundleId: string, artifacts: ArtifactRef[]): ArtifactBundle {
    return {
      bundleId,
      artifacts,
      createdTimestamp: Date.now(),
    };
  }
}
