/**
 * Vendored lipis/flag-icons provider — fully deterministic, zero LLM.
 *
 * Flags are rasterised from the pinned MIT SVG pack with @resvg/resvg-js (a
 * prebuilt WASM-free native binding; no cairosvg, no browser). A mis-rendered
 * flag would make a "guess the flag" answer WRONG, so raster output is a
 * correctness gate pinned by sha256 in tests, not an aesthetic detail.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { Resvg } from "@resvg/resvg-js";

import type { CandidateAsset } from "./VisualIntelligenceTypes";
import { sha256Hex, type AssetRecord } from "./assetIntegrity";

const VENDOR_DIR = fileURLToPath(new URL("./flag-pack/flag-icons/4x3", import.meta.url));

export const FLAG_LICENSE = "MIT";
export const FLAG_ATTRIBUTION =
  "Flag icon by lipis/flag-icons (MIT). https://github.com/lipis/flag-icons";

export interface RasterizedFlag {
  png: Buffer;
  sha256: string;
  record: AssetRecord;
  width: number;
  height: number;
}

export function flagSvgPath(code: string): string {
  const normalized = code.trim().toLowerCase();
  if (!/^[a-z]{2}(-[a-z]{2,})?$/.test(normalized)) {
    throw new Error(`Invalid flag code: ${JSON.stringify(code)}`);
  }
  const svgPath = path.join(VENDOR_DIR, `${normalized}.svg`);
  if (!existsSync(svgPath)) {
    throw new Error(`Unknown flag code: ${JSON.stringify(code)}`);
  }
  return svgPath;
}

export function rasterizeFlag(code: string, width = 512): RasterizedFlag {
  const svg = readFileSync(flagSvgPath(code), "utf8");
  const render = new Resvg(svg, { fitTo: { mode: "width", value: width } }).render();
  const png = Buffer.from(render.asPng());
  const sha256 = sha256Hex(png);
  return {
    png,
    sha256,
    record: { source: "flag-icons", license: FLAG_LICENSE, attribution: FLAG_ATTRIBUTION, sha256 },
    width: render.width,
    height: render.height,
  };
}

export function resolveFlagAsset(code: string, width = 512): CandidateAsset {
  const raster = rasterizeFlag(code, width);
  return {
    id: `flag_${code.trim().toLowerCase()}`,
    storageKey: "",
    sha256: raster.sha256,
    dhash: "",
    license: FLAG_LICENSE,
    author: "lipis/flag-icons",
    sourceUrl: "https://github.com/lipis/flag-icons",
    title: `Flag: ${code.trim().toLowerCase()}`,
    description: "",
    credits: FLAG_ATTRIBUTION,
    attributionRequired: true,
    qualityScore: 10,
    width: raster.width,
    height: raster.height,
    tags: ["flag", code.trim().toLowerCase()],
    source: "flag-icons",
    usageCount: 0,
  };
}

export class FlagIconsProvider {
  id = "flag-icons";

  async search(query: string, count = 5): Promise<CandidateAsset[]> {
    const codes = query
      .split(/[^a-z-]+/i)
      .map((token) => token.toLowerCase())
      .filter((token) => /^[a-z]{2}(-[a-z]{2,})?$/.test(token))
      .filter((code) => existsSync(path.join(VENDOR_DIR, `${code}.svg`)))
      .slice(0, count);
    return codes.map((code) => resolveFlagAsset(code));
  }

  async health(): Promise<boolean> {
    return existsSync(VENDOR_DIR);
  }
}