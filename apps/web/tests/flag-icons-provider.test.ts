import { describe, expect, it } from "vitest";
import {
  FLAG_ATTRIBUTION,
  FLAG_LICENSE,
  flagSvgPath,
  rasterizeFlag,
  resolveFlagAsset,
} from "@/lib/visual-assets/flagIcons";

// Pinned raster sha256 at width=512. These ARE the correctness gate: a flag
// rendered wrong would make the quiz answer wrong. If resvg or the vendored SVG
// changes, these must be regenerated deliberately, not silently accepted.
const PINNED: Record<string, string> = {
  us: "a3d9463ec69911dfec27d7253e3fcbbdd69a25aac5df5911824ef7b6aaa4280f",
  jp: "6971193980dcd593dae0c0f15935cf0d252c4bc62d0889e925a0d3cd35cb7f55",
  fr: "fcc4212db18f1b70161dfd2df955d50a57b22193f21e136ea6b88ed89960e657",
  de: "4e054f1a759b8ad684ee6e929f843897484b78db7ce757d90aae184e3058c836",
  br: "0b92e80eae196726f8c9bb28faf928645c371abe48261bc6dd646dbafc53d15a",
  gb: "cd9873c25dd7535788c3f5bdb63036f47579fdfe0f206974ea69ccd71cb688ab",
  in: "1d021cbc2c53bd8dec0d4e81c123c7b0624333565200cd3d4055c52691510802",
  it: "a643e1ea760bf24b3c34fd6d74ede49cd060da39d005b9f08b4c03b29b17ddd2",
};

describe("vendored flag-icons (deterministic, zero LLM)", () => {
  for (const [code, expected] of Object.entries(PINNED)) {
    it(`rasterizes ${code} to the pinned fidelity hash`, () => {
      const raster = rasterizeFlag(code, 512);
      expect(raster.png.subarray(0, 4).toString("hex")).toBe("89504e47"); // PNG magic
      expect(raster.sha256).toBe(expected);
      expect(raster.width).toBe(512);
    });
  }

  it("flag asset carries MIT license, attribution and a real sha256", () => {
    const asset = resolveFlagAsset("jp");
    expect(asset.source).toBe("flag-icons");
    expect(asset.license).toBe(FLAG_LICENSE);
    expect(asset.credits).toContain("lipis/flag-icons");
    expect(asset.credits).toBe(FLAG_ATTRIBUTION);
    expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(asset.sha256).toBe(PINNED.jp);
  });

  it("distinct flags have distinct hashes", () => {
    expect(rasterizeFlag("us").sha256).not.toBe(rasterizeFlag("br").sha256);
  });

  it("rejects unknown and malformed codes", () => {
    expect(() => flagSvgPath("zz")).toThrow(/Unknown flag/);
    expect(() => flagSvgPath("not-a-code")).toThrow(/Invalid flag/);
  });
});