import { describe, expect, it } from "vitest";
import { rasterizeFlag } from "@/lib/visual-assets/flagIcons";

/**
 * Multi-size flag gate.
 *
 * The width-512 hashes pinned in flag-icons-provider.test.ts are a FIXTURE-
 * REGRESSION gate for that one size — they do NOT prove fidelity at other
 * sizes. This table pins several sizes so a raster regression at any of them
 * fails loudly. A hash can only detect change; true correctness still needs a
 * human/visual check of the rendered flag.
 */
const FIXTURES: Record<string, Record<number, string>> = {
  us: {
    64: "8de37548e2c8516d5530bb522b4850d9a2a92fedb5ee3b0362ad9f0125e912e0",
    128: "fee561120a6e2522637d17b7f4a343fca9838c89f69b4164ea558188bbd80b5b",
    256: "ad9d287b55b934fca29e476d64ffe54888bde9c5253a528d4c8bf27cad274bb0",
    512: "a3d9463ec69911dfec27d7253e3fcbbdd69a25aac5df5911824ef7b6aaa4280f",
    1024: "79495a7a6e0fb954bb34482e72c616e5b1601c430445c03e2b1bfddc23d0772f",
  },
  br: {
    64: "0cfa6831b79440ef986459562fee893f6974b526d336cdb0b6cb956f4f8e218e",
    128: "f2cf1e39a3c3d1ea37d16de7f184185f358254d72d4836a36c1ac5bd9a88c3bf",
    256: "677dabae1270e54a7d6bb5c4504c338513acb5c60c0aefb54cc6f93e40011d72",
    512: "0b92e80eae196726f8c9bb28faf928645c371abe48261bc6dd646dbafc53d15a",
    1024: "bb530590097fb82250f97ce73d6ea697a4f590c576beed1c1e890d4415e34ec8",
  },
};

const SIZES = [64, 128, 256, 512, 1024];

describe("flag raster multi-size gate", () => {
  for (const [code, bySize] of Object.entries(FIXTURES)) {
    for (const width of SIZES) {
      it(`${code}@${width} matches its per-size fixture`, () => {
        const raster = rasterizeFlag(code, width);
        expect(raster.width).toBe(width);
        // 4x3 canvas: height is always 3/4 of width, independent of size.
        expect(raster.height).toBe(Math.round(width * 0.75));
        expect(raster.png.subarray(0, 4).toString("hex")).toBe("89504e47");
        expect(raster.sha256).toBe(bySize[width]);
      });
    }
  }

  it("is deterministic at an arbitrary size", () => {
    expect(rasterizeFlag("us", 333).sha256).toBe(rasterizeFlag("us", 333).sha256);
  });
});