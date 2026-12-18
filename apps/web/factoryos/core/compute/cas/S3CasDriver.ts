import * as crypto from "node:crypto";
import * as fs from "node:fs";

export interface S3CasConfig {
  endpointUrl: string;
  bucketName: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function hmacSha256(key: Buffer | string, msg: string): Buffer {
  return crypto.createHmac("sha256", key).update(msg, "utf8").digest();
}

function signingKey(secret: string, dateStamp: string, region: string): Buffer {
  const kDate = hmacSha256(`AWS4${secret}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, "s3");
  return hmacSha256(kService, "aws4_request");
}

export function assertCasKey(key: string): string {
  const clean = key.replace(/^\/+/, "");
  if (!clean.startsWith("cas/")) {
    throw new Error(`[S3CasDriver] Key must be under 'cas/' prefix, got: ${key}`);
  }
  return clean;
}

export function loadS3CasConfig(): S3CasConfig {
  let endpointUrl = (process.env.B2_ENDPOINT_URL || process.env.B2_ENDPOINT || "").trim().replace(/\/+$/, "");
  if (endpointUrl && !endpointUrl.startsWith("http")) {
    endpointUrl = `https://${endpointUrl}`;
  }
  const bucketName = (process.env.B2_BUCKET_NAME || "").trim();
  const derivedRegion = endpointUrl.match(/s3\.([a-z0-9-]+)\.backblazeb2\.com/i)?.[1];
  const region = (process.env.B2_REGION || derivedRegion || "us-east-1").trim();
  const accessKeyId = (process.env.B2_APPLICATION_KEY_ID || process.env.AWS_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.B2_APPLICATION_KEY || process.env.AWS_SECRET_ACCESS_KEY || "").trim();

  if (!endpointUrl || !bucketName || !accessKeyId || !secretAccessKey) {
    throw new Error("[S3CasDriver] Missing B2_ENDPOINT_URL, B2_BUCKET_NAME, B2_APPLICATION_KEY_ID, or B2_APPLICATION_KEY");
  }
  return { endpointUrl, bucketName, region, accessKeyId, secretAccessKey };
}

export class S3CasDriver {
  private readonly cfg: S3CasConfig;

  constructor(cfg?: S3CasConfig) {
    this.cfg = cfg || loadS3CasConfig();
  }

  public getBucketName(): string {
    return this.cfg.bucketName;
  }

  public keyFor(sha256: string, ext: string): string {
    const cleanExt = ext ? (ext.startsWith(".") ? ext : `.${ext}`) : "";
    return assertCasKey(`cas/${sha256.substring(0, 2)}/${sha256}${cleanExt}`);
  }

  public uriForKey(key: string): string {
    return `s3://${this.cfg.bucketName}/${assertCasKey(key)}`;
  }

  public parseUri(uri: string): { bucket: string; key: string } {
    if (!uri.startsWith("s3://")) {
      throw new Error(`[S3CasDriver] Invalid s3 URI: ${uri}`);
    }
    const rest = uri.slice(5);
    const slash = rest.indexOf("/");
    if (slash <= 0) throw new Error(`[S3CasDriver] Malformed s3 URI: ${uri}`);
    const bucket = rest.slice(0, slash);
    const key = assertCasKey(rest.slice(slash + 1));
    return { bucket, key };
  }

  public static keyFromUri(uri: string): string {
    if (!uri.startsWith("s3://")) {
      throw new Error(`[S3CasDriver] Invalid s3 URI: ${uri}`);
    }
    return assertCasKey(uri.slice(5).replace(/^[^/]+\//, ""));
  }

  private signedHeaders(method: string, key: string, payloadHash: string, contentType?: string): Record<string, string> {
    const host = new URL(this.cfg.endpointUrl).host;
    const cleanKey = assertCasKey(key);
    const uri = `/${this.cfg.bucketName}/${cleanKey}`;
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);

    const headersList: Array<[string, string]> = [
      ["host", host],
      ["x-amz-content-sha256", payloadHash],
      ["x-amz-date", amzDate],
    ];
    if (contentType) {
      headersList.push(["content-type", contentType]);
    }
    headersList.sort((a, b) => a[0].localeCompare(b[0]));

    const canonHeaders = headersList.map(([k, v]) => `${k}:${v}\n`).join("");
    const signedNames = headersList.map(([k]) => k).join(";");
    const canonReq = `${method}\n${uri}\n\n${canonHeaders}\n${signedNames}\n${payloadHash}`;
    const scope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;
    const sts = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${crypto.createHash("sha256").update(canonReq).digest("hex")}`;
    const sig = hmacSha256(signingKey(this.cfg.secretAccessKey, dateStamp, this.cfg.region), sts).toString("hex");
    const auth = `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${scope}, SignedHeaders=${signedNames}, Signature=${sig}`;

    const out: Record<string, string> = {
      Host: host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: auth,
    };
    if (contentType) out["Content-Type"] = contentType;
    return out;
  }

  public async headObject(key: string): Promise<boolean> {
    const cleanKey = assertCasKey(key);
    const emptyHash = crypto.createHash("sha256").update("").digest("hex");
    const res = await fetch(`${this.cfg.endpointUrl}/${this.cfg.bucketName}/${cleanKey}`, {
      method: "HEAD",
      headers: this.signedHeaders("HEAD", cleanKey, emptyHash),
    });
    return res.ok;
  }

  public async putFile(filePath: string, sha256: string, ext: string, mimeType: string): Promise<string> {
    const key = this.keyFor(sha256, ext);
    const exists = await this.headObject(key);
    if (!exists) {
      const body = await fs.promises.readFile(filePath);
      const payloadHash = crypto.createHash("sha256").update(body).digest("hex");
      const res = await fetch(`${this.cfg.endpointUrl}/${this.cfg.bucketName}/${key}`, {
        method: "PUT",
        headers: this.signedHeaders("PUT", key, payloadHash, mimeType),
        body,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`[S3CasDriver] PutObject failed (${res.status}): ${errText.slice(0, 200)}`);
      }
    }
    return this.uriForKey(key);
  }

  public async verifyUriIntegrity(
    uri: string,
    expectedSha256: string,
    expectedByteLength?: number,
  ): Promise<{ valid: boolean; actualSha256?: string; byteLength?: number; error?: string }> {
    const { bucket, key } = this.parseUri(uri);
    const emptyHash = crypto.createHash("sha256").update("").digest("hex");
    const res = await fetch(`${this.cfg.endpointUrl}/${bucket}/${key}`, {
      method: "GET",
      headers: this.signedHeaders("GET", key, emptyHash),
    });
    if (!res.ok || !res.body) {
      return { valid: false, error: `S3 object missing or unreadable (${res.status}) at ${uri}` };
    }

    const hash = crypto.createHash("sha256");
    let received = 0;
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        hash.update(value);
      }
    }
    const actualSha256 = hash.digest("hex");
    if (expectedByteLength !== undefined && received !== expectedByteLength) {
      return {
        valid: false,
        actualSha256,
        byteLength: received,
        error: `Byte length mismatch! Expected ${expectedByteLength}, received ${received}`,
      };
    }
    if (actualSha256 !== expectedSha256) {
      return {
        valid: false,
        actualSha256,
        byteLength: received,
        error: `Digest mismatch! Expected ${expectedSha256}, calculated ${actualSha256}`,
      };
    }
    return { valid: true, actualSha256, byteLength: received };
  }

  /** Streams an S3 object to a local file (used only when a verifier needs physical bytes). */
  public async downloadToFile(
    uri: string,
    destination: string,
  ): Promise<{ sha256: string; byteLength: number }> {
    const { bucket, key } = this.parseUri(uri);
    const emptyHash = crypto.createHash("sha256").update("").digest("hex");
    const res = await fetch(`${this.cfg.endpointUrl}/${bucket}/${key}`, {
      method: "GET",
      headers: this.signedHeaders("GET", key, emptyHash),
    });
    if (!res.ok || !res.body) {
      throw new Error(`[S3CasDriver] GetObject failed (${res.status}) at ${uri}`);
    }

    const hash = crypto.createHash("sha256");
    let received = 0;
    const out = fs.createWriteStream(destination);
    try {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        hash.update(value);
        received += value.byteLength;
        if (!out.write(Buffer.from(value))) {
          await new Promise((resolve) => out.once("drain", resolve));
        }
      }
    } catch (err) {
      out.destroy();
      await fs.promises.rm(destination, { force: true }).catch(() => {});
      throw err;
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.on("error", reject);
    });
    return { sha256: hash.digest("hex"), byteLength: received };
  }

  public getPresignedUrl(method: "GET" | "PUT", key: string, expiresSeconds = 300): string {
    const cleanKey = assertCasKey(key);
    const host = new URL(this.cfg.endpointUrl).host;
    const uri = `/${this.cfg.bucketName}/${cleanKey}`;
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const scope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;

    const params = new URLSearchParams([
      ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
      ["X-Amz-Credential", `${this.cfg.accessKeyId}/${scope}`],
      ["X-Amz-Date", amzDate],
      ["X-Amz-Expires", String(expiresSeconds)],
      ["X-Amz-SignedHeaders", "host"],
    ]);
    const qs = params.toString();
    const canonReq = `${method}\n${uri}\n${qs}\nhost:${host}\n\nhost\nUNSIGNED-PAYLOAD`;
    const sts = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${crypto.createHash("sha256").update(canonReq).digest("hex")}`;
    const sig = hmacSha256(signingKey(this.cfg.secretAccessKey, dateStamp, this.cfg.region), sts).toString("hex");
    return `${this.cfg.endpointUrl}${uri}?${qs}&X-Amz-Signature=${sig}`;
  }
}
