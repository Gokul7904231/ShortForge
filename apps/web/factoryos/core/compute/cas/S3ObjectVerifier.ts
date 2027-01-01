import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface S3UriParts {
  bucket: string;
  key: string;
}

export interface S3VerifyResult {
  ok: boolean;
  actualSha256?: string;
  actualByteLength?: number;
  tempFilePath?: string;
  error?: string;
}

export function parseS3Uri(uri: string): S3UriParts | null {
  if (!uri.startsWith("s3://")) return null;
  const rest = uri.slice("s3://".length);
  const slashIdx = rest.indexOf("/");
  if (slashIdx <= 0 || slashIdx === rest.length - 1) return null;
  return {
    bucket: rest.slice(0, slashIdx),
    key: rest.slice(slashIdx + 1),
  };
}

const FULL_AUDIT_TIERS = new Set(["flagship", "paid", "pro", "enterprise"]);

export function shouldSampleS3Audit(
  jobId: string,
  overrideHeader?: string | null,
  tier?: string | null,
): boolean {
  if (overrideHeader === "1" || overrideHeader === "true") return true;
  if (tier && FULL_AUDIT_TIERS.has(tier.toLowerCase().trim())) return true;
  if (overrideHeader === "0" || overrideHeader === "false") return false;
  const digest = crypto.createHash("sha256").update(jobId).digest();
  const bucket = digest.readUInt32BE(0) % 10;
  return bucket === 0;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function encodeS3Path(key: string): string {
  return key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export function buildSignedS3GetRequest(parts: S3UriParts): {
  url: string;
  headers: Record<string, string>;
} {
  const endpointRaw =
    process.env.B2_ENDPOINT_URL ||
    process.env.S3_ENDPOINT_URL ||
    process.env.B2_ENDPOINT ||
    "";
  const region = process.env.B2_REGION || process.env.S3_REGION || "us-east-1";
  const accessKeyId =
    process.env.B2_APPLICATION_KEY_ID || process.env.S3_ACCESS_KEY_ID || "";
  const secretAccessKey =
    process.env.B2_APPLICATION_KEY || process.env.S3_SECRET_ACCESS_KEY || "";

  if (!endpointRaw || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "Missing S3/B2 credentials or endpoint (B2_ENDPOINT_URL, B2_APPLICATION_KEY_ID, B2_APPLICATION_KEY).",
    );
  }

  const host = endpointRaw.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const canonicalUri = `/${parts.bucket}/${encodeS3Path(parts.key)}`;
  const url = `https://${host}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex("");

  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    "GET",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url,
    headers: {
      host,
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization: authorization,
    },
  };
}

export async function verifyS3ObjectStream(opts: {
  s3Uri: string;
  expectedSha256: string;
  expectedByteLength?: number;
  downloadToTemp: boolean;
  jobId: string;
}): Promise<S3VerifyResult> {
  const parts = parseS3Uri(opts.s3Uri);
  if (!parts) {
    return { ok: false, error: `Invalid s3:// URI: ${opts.s3Uri}` };
  }

  let tempFilePath: string | undefined;
  let writeStream: fs.WriteStream | undefined;

  try {
    const signed = buildSignedS3GetRequest(parts);
    const res = await fetch(signed.url, {
      method: "GET",
      headers: signed.headers,
    });

    if (!res.ok || !res.body) {
      return {
        ok: false,
        error: `S3 fetch failed for ${opts.s3Uri}: HTTP ${res.status}`,
      };
    }

    if (opts.downloadToTemp) {
      const safeJob = opts.jobId.replace(/[^a-zA-Z0-9_-]/g, "_");
      tempFilePath = path.join(
        os.tmpdir(),
        `s3-audit-${safeJob}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.mp4`,
      );
      writeStream = fs.createWriteStream(/*turbopackIgnore: true*/ tempFilePath);
    }

    const hash = crypto.createHash("sha256");
    let actualByteLength = 0;
    const reader = res.body.getReader();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        actualByteLength += value.length;
        hash.update(value);
        if (writeStream) {
          if (!writeStream.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => writeStream!.once("drain", resolve));
          }
        }
      }
    }

    if (writeStream) {
      await new Promise<void>((resolve, reject) => {
        writeStream!.end(() => resolve());
        writeStream!.on("error", reject);
      });
      writeStream = undefined;
    }

    const actualSha256 = hash.digest("hex");
    const expectedSha = opts.expectedSha256.toLowerCase().trim();

    if (
      typeof opts.expectedByteLength === "number" &&
      actualByteLength !== opts.expectedByteLength
    ) {
      if (tempFilePath && fs.existsSync(/*turbopackIgnore: true*/ tempFilePath)) fs.unlinkSync(/*turbopackIgnore: true*/ tempFilePath);
      return {
        ok: false,
        actualSha256,
        actualByteLength,
        error: `S3 byte-length mismatch: expected ${opts.expectedByteLength}, got ${actualByteLength}`,
      };
    }

    if (actualSha256 !== expectedSha) {
      if (tempFilePath && fs.existsSync(/*turbopackIgnore: true*/ tempFilePath)) fs.unlinkSync(/*turbopackIgnore: true*/ tempFilePath);
      return {
        ok: false,
        actualSha256,
        actualByteLength,
        error: `S3 SHA-256 mismatch: expected ${expectedSha}, got ${actualSha256}`,
      };
    }

    return {
      ok: true,
      actualSha256,
      actualByteLength,
      tempFilePath,
    };
  } catch (err: any) {
    if (writeStream) {
      try {
        writeStream.close();
      } catch {
        // ignore
      }
    }
    if (tempFilePath && fs.existsSync(/*turbopackIgnore: true*/ tempFilePath)) {
      try {
        fs.unlinkSync(/*turbopackIgnore: true*/ tempFilePath);
      } catch {
        // ignore
      }
    }
    return {
      ok: false,
      error: err?.message || `Failed to verify S3 artifact ${opts.s3Uri}`,
    };
  }
}
