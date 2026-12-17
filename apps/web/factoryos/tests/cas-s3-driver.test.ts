import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { ContentAddressedStore } from "../core/compute/cas/ContentAddressedStore";
import { S3CasDriver } from "../core/compute/cas/S3CasDriver";

describe("ContentAddressedStore S3CasDriver (Backblaze B2)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.stubEnv("CAS_DRIVER", "s3");
    vi.stubEnv("B2_ENDPOINT_URL", "https://s3.eu-central-003.backblazeb2.com");
    vi.stubEnv("B2_BUCKET_NAME", "botkeep-storage");
    vi.stubEnv("B2_REGION", "eu-central-003");
    vi.stubEnv("B2_APPLICATION_KEY_ID", "test-key-id");
    vi.stubEnv("B2_APPLICATION_KEY", "test-secret-key");
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uploads under cas/{shard}/{sha256}{ext} via S3 PutObject and verifies streaming SHA-256 via GetObject", async () => {
    const payload = Buffer.from("shortforge-s3-cas-test-bytes");
    const expectedSha = crypto.createHash("sha256").update(payload).digest("hex");
    const expectedKey = `cas/${expectedSha.slice(0, 2)}/${expectedSha}.mp4`;

    const tmpFile = path.join(os.tmpdir(), `sf-s3-cas-${Date.now()}.mp4`);
    fs.writeFileSync(tmpFile, payload);

    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method || "GET").toUpperCase();
      const headers = (init?.headers || {}) as Record<string, string>;
      calls.push({ url, method, headers });

      if (method === "HEAD") {
        return new Response(null, { status: 404 });
      }
      if (method === "PUT") {
        expect(url).toBe(`https://s3.eu-central-003.backblazeb2.com/botkeep-storage/${expectedKey}`);
        expect(headers.Authorization || headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test-key-id\//);
        return new Response(null, { status: 200 });
      }
      if (method === "GET") {
        expect(url).toBe(`https://s3.eu-central-003.backblazeb2.com/botkeep-storage/${expectedKey}`);
        return new Response(payload, { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;

    const cas = ContentAddressedStore.resetInstanceForTesting();
    const ref = await cas.putFile(tmpFile, "output_mp4", "video/mp4");
    fs.rmSync(tmpFile, { force: true });

    expect(ref.sha256).toBe(expectedSha);
    expect(ref.byteLength).toBe(payload.length);
    expect(ref.uri).toBe(`s3://botkeep-storage/${expectedKey}`);

    const verifyRes = await cas.verifyArtifactIntegrity(ref);
    expect(verifyRes.valid).toBe(true);
    expect(verifyRes.actualSha256).toBe(expectedSha);

    const presignedGet = cas.getPresignedUrl("GET", expectedKey, 120);
    expect(presignedGet).toContain(`https://s3.eu-central-003.backblazeb2.com/botkeep-storage/${expectedKey}`);
    expect(presignedGet).toContain("X-Amz-Signature=");
  });

  it("fails closed when S3 GetObject bytes do not match ref.sha256", async () => {
    const expectedSha = "a".repeat(64);
    const key = `cas/aa/${expectedSha}.mp4`;

    globalThis.fetch = vi.fn(async () => new Response(Buffer.from("tampered-bytes"), { status: 200 })) as typeof fetch;

    const cas = ContentAddressedStore.resetInstanceForTesting();
    const verifyRes = await cas.verifyArtifactIntegrity({
      artifactId: `cas_${expectedSha.slice(0, 16)}`,
      role: "output_mp4",
      sha256: expectedSha,
      byteLength: 14,
      mimeType: "video/mp4",
      uri: `s3://botkeep-storage/${key}`,
    });

    expect(verifyRes.valid).toBe(false);
    expect(verifyRes.error).toMatch(/Digest mismatch/i);
  });

  it("rejects an s3 object whose streamed byte length differs from the declared length", async () => {
    const payload = Buffer.from("shortforge-s3-length-check");
    const sha = crypto.createHash("sha256").update(payload).digest("hex");
    const key = `cas/${sha.slice(0, 2)}/${sha}.mp4`;

    globalThis.fetch = vi.fn(async () => new Response(payload, { status: 200 })) as typeof fetch;

    const driver = new S3CasDriver();
    const res = await driver.verifyUriIntegrity(`s3://botkeep-storage/${key}`, sha, payload.length + 7);

    expect(res.valid).toBe(false);
    expect(res.byteLength).toBe(payload.length);
    expect(res.error).toMatch(/byte length|byte-length/i);
  });

  it("streams an s3 object to disk for the 10% audit and reports its digest + length", async () => {
    const payload = Buffer.from("shortforge-s3-audit-download-bytes");
    const sha = crypto.createHash("sha256").update(payload).digest("hex");
    const key = `cas/${sha.slice(0, 2)}/${sha}.mp4`;
    const dest = path.join(os.tmpdir(), `sf-s3-audit-${Date.now()}.mp4`);

    globalThis.fetch = vi.fn(async () => new Response(payload, { status: 200 })) as typeof fetch;

    const driver = new S3CasDriver();
    const result = await driver.downloadToFile(`s3://botkeep-storage/${key}`, dest);

    expect(result.sha256).toBe(sha);
    expect(result.byteLength).toBe(payload.length);
    expect(fs.readFileSync(dest).equals(payload)).toBe(true);
    fs.rmSync(dest, { force: true });
  });

  it("removes the partial download when the s3 stream fails", async () => {
    const sha = "c".repeat(64);
    const key = `cas/cc/${sha}.mp4`;
    const dest = path.join(os.tmpdir(), `sf-s3-audit-fail-${Date.now()}.mp4`);

    globalThis.fetch = vi.fn(async () => new Response("nope", { status: 500 })) as typeof fetch;

    const driver = new S3CasDriver();
    await expect(driver.downloadToFile(`s3://botkeep-storage/${key}`, dest)).rejects.toThrow(/GetObject failed/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it("rejects presigned URLs outside the cas/ prefix", () => {
    const cas = ContentAddressedStore.resetInstanceForTesting();
    expect(() => cas.getPresignedUrl("PUT", "outside/evil.mp4", 120)).toThrow(/cas\//i);
  });
});
