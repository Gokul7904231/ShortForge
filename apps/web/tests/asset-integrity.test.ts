import { describe, expect, it, vi } from "vitest";
import {
  materializeAsset,
  sha256Hex,
  toAssetRecord,
} from "@/lib/visual-assets/assetIntegrity";

describe("asset integrity", () => {
  it("computes the real sha256 of bytes", () => {
    // Known SHA-256("abc").
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });

  it("refuses an empty sha256 (integrity defect)", () => {
    expect(() => toAssetRecord({ source: "wikimedia", license: "CC-BY", sha256: "" })).toThrow(
      /empty sha256/i
    );
  });

  it("records source, license, attribution and sha256", () => {
    const record = toAssetRecord({
      source: "openverse",
      license: "CC0",
      sha256: "a".repeat(64),
      credits: "Image by Ada",
    });
    expect(record).toEqual({
      source: "openverse",
      license: "CC0",
      attribution: "Image by Ada",
      sha256: "a".repeat(64),
    });
  });

  it("materializes fetched bytes into a real sha256 record", async () => {
    const fetchMock = vi.fn(async () => new Response(Buffer.from("hello"), { status: 200 }));
    const out = await materializeAsset(
      { source: "wikimedia", license: "CC-BY", sha256: "", originalUrl: "https://x/y.jpg", credits: "c" },
      fetchMock as unknown as typeof fetch
    );
    expect(out.sha256).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    );
    expect(out.assetRecord.sha256).toBe(out.sha256);
  });

  it("rejects assets with no originalUrl", async () => {
    await expect(
      materializeAsset({ source: "x", license: "y", sha256: "" })
    ).rejects.toThrow(/originalUrl/);
  });
});