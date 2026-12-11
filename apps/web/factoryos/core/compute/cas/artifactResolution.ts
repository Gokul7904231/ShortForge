import * as fs from "node:fs";
import * as path from "node:path";
import { S3CasDriver } from "./S3CasDriver";

export interface ResolvedCasArtifact {
  localPath: string;
  byteLength: number;
  cleanup: () => Promise<void>;
}

/**
 * Resolves a CAS URI to something the completion gate can inspect.
 * s3:// objects are verified by streaming SHA-256 + byte length; a local
 * copy is materialised only when a physical verifier (ffprobe/ffmpeg) needs it.
 */
export async function resolveCasArtifactForVerification(opts: {
  casUri: string;
  sha256: string;
  byteLength?: number;
  needLocalCopy: boolean;
  tmpDir?: string;
}): Promise<ResolvedCasArtifact> {
  const { casUri, sha256, byteLength, needLocalCopy } = opts;

  if (!casUri.startsWith("s3://")) {
    if (!fs.existsSync(casUri)) {
      throw new Error(`Physical artifact not found at staged CAS path: ${casUri}`);
    }
    const size = fs.statSync(casUri).size;
    if (byteLength !== undefined && byteLength !== size) {
      throw new Error(`Byte length mismatch at ${casUri}: declared ${byteLength}, actual ${size}`);
    }
    return { localPath: casUri, byteLength: size, cleanup: async () => {} };
  }

  const driver = new S3CasDriver();
  if (!needLocalCopy) {
    const verified = await driver.verifyUriIntegrity(casUri, sha256, byteLength);
    if (!verified.valid || verified.byteLength === undefined) {
      throw new Error(verified.error || `S3 artifact unreadable at ${casUri}`);
    }
    return { localPath: casUri, byteLength: verified.byteLength, cleanup: async () => {} };
  }

  const dir = opts.tmpDir || path.join(process.cwd(), "data", "cas_audit");
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(casUri) || ".mp4";
  const localPath = path.join(dir, `${sha256}.${process.pid}.${Date.now()}${ext}`);
  const cleanup = async () => {
    await fs.promises.rm(localPath, { force: true }).catch(() => {});
  };

  try {
    const downloaded = await driver.downloadToFile(casUri, localPath);
    if (downloaded.sha256 !== sha256) {
      throw new Error(`Digest mismatch! Expected ${sha256}, calculated ${downloaded.sha256}`);
    }
    if (byteLength !== undefined && downloaded.byteLength !== byteLength) {
      throw new Error(`Byte length mismatch! Expected ${byteLength}, received ${downloaded.byteLength}`);
    }
    return { localPath, byteLength: downloaded.byteLength, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
