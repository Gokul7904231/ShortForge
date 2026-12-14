/**
 * Asset integrity: every asset must carry a real sha256 of the bytes that were
 * actually fetched. An empty sha256 is a defect (it defeats CAS + provenance),
 * so `toAssetRecord` throws rather than emit an unhashed record.
 */
import { createHash } from "node:crypto";

export interface AssetRecord {
  source: string;
  license: string;
  attribution: string;
  sha256: string;
}

export function sha256Hex(bytes: Uint8Array | Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export interface HasIntegrityFields {
  source: string;
  license: string;
  sha256: string;
  credits?: string;
  attribution?: string;
}

export function toAssetRecord(asset: HasIntegrityFields): AssetRecord {
  if (!asset.sha256 || asset.sha256.trim() === "") {
    throw new Error(
      `Refusing asset with empty sha256 (source=${asset.source}) — integrity defect.`
    );
  }
  return {
    source: asset.source,
    license: asset.license,
    attribution: asset.attribution ?? asset.credits ?? "",
    sha256: asset.sha256,
  };
}

export interface MaterializableAsset extends HasIntegrityFields {
  originalUrl?: string;
}

/**
 * Download an asset's bytes, compute the real sha256, and return the record.
 * Pass an explicit `fetchImpl` in tests; production uses global fetch.
 */
export async function materializeAsset<T extends MaterializableAsset>(
  asset: T,
  fetchImpl: typeof fetch = fetch
): Promise<T & { sha256: string; assetRecord: AssetRecord }> {
  if (!asset.originalUrl) {
    throw new Error(`materializeAsset requires originalUrl (source=${asset.source})`);
  }
  const res = await fetchImpl(asset.originalUrl);
  if (!res.ok) {
    throw new Error(`materializeAsset fetch failed: HTTP ${res.status}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  const sha256 = sha256Hex(buffer);
  const withSha = { ...asset, sha256 };
  return { ...withSha, assetRecord: toAssetRecord(withSha) };
}