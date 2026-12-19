import crypto from "node:crypto";
import type { VisualSafetyCategory, VisualSafetyVerdict } from "./VisualSafetyGate";

export const VISUAL_SAFETY_POLICY_VERSION = "v1";
const L1_MAX_ENTRIES = 2000;
const TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const FIRESTORE_COLLECTION = "visual_safety_cache";

export interface VisualSafetyCacheEntry {
  verdict: "SAFE" | "UNSAFE";
  category: VisualSafetyCategory;
  reason: string;
  imageUrl: string;
  policyVersion: string;
  checkedAt: string;
  expiresAt: string;
}

export interface VisualSafetyL2Store {
  get(docId: string): Promise<VisualSafetyCacheEntry | null>;
  set(docId: string, entry: VisualSafetyCacheEntry): Promise<void>;
}

const l1Cache = new Map<string, VisualSafetyCacheEntry>();
let l2Override: VisualSafetyL2Store | null | undefined = undefined;

export function setVisualSafetyL2StoreForTesting(store: VisualSafetyL2Store | null | undefined): void {
  l2Override = store;
}

export function clearVisualSafetyL1Cache(): void {
  l1Cache.clear();
}

export function normalizeImageUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = "";
    parsed.protocol = parsed.protocol.toLowerCase();
    parsed.hostname = parsed.hostname.toLowerCase();
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.toLowerCase().startsWith("utm_")) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

export function buildVisualSafetyCacheKey(
  imageUrl: string,
  policyVersion: string = VISUAL_SAFETY_POLICY_VERSION,
): { docId: string; sha256: string; normalizedUrl: string } {
  const normalizedUrl = normalizeImageUrl(imageUrl);
  const sha256 = crypto.createHash("sha256").update(normalizedUrl).digest("hex");
  return {
    docId: `${policyVersion}_${sha256}`,
    sha256,
    normalizedUrl,
  };
}

function getDefaultL2Store(): VisualSafetyL2Store | null {
  if (l2Override !== undefined) return l2Override;
  try {
    // Dynamic require avoids pulling firebase-admin into pure browser/test bundles unless configured
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { db } = require("@/lib/firebase-admin");
    if (!db || typeof db.collection !== "function") return null;
    return {
      async get(docId: string) {
        const snap = await db.collection(FIRESTORE_COLLECTION).doc(docId).get();
        if (!snap?.exists) return null;
        return snap.data() as VisualSafetyCacheEntry;
      },
      async set(docId: string, entry: VisualSafetyCacheEntry) {
        await db.collection(FIRESTORE_COLLECTION).doc(docId).set(entry);
      },
    };
  } catch {
    return null;
  }
}

function isEntryFresh(entry: VisualSafetyCacheEntry | null | undefined, nowMs: number): entry is VisualSafetyCacheEntry {
  if (!entry) return false;
  if (entry.verdict !== "SAFE" && entry.verdict !== "UNSAFE") return false;
  if (entry.policyVersion !== VISUAL_SAFETY_POLICY_VERSION) return false;
  const expiresMs = Date.parse(entry.expiresAt);
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

function l1Set(docId: string, entry: VisualSafetyCacheEntry): void {
  if (l1Cache.has(docId)) l1Cache.delete(docId);
  l1Cache.set(docId, entry);
  if (l1Cache.size > L1_MAX_ENTRIES) {
    const oldestKey = l1Cache.keys().next().value;
    if (oldestKey) l1Cache.delete(oldestKey);
  }
}

export async function getCachedVisualSafetyVerdict(
  imageUrl: string,
  nowMs: number = Date.now(),
): Promise<VisualSafetyVerdict | null> {
  const { docId, sha256 } = buildVisualSafetyCacheKey(imageUrl);

  const l1Hit = l1Cache.get(docId);
  if (isEntryFresh(l1Hit, nowMs)) {
    l1Set(docId, l1Hit); // refresh LRU position
    console.info(JSON.stringify({ event: "visual_safety_cache_hit", tier: "L1", docId }));
    return {
      url: imageUrl,
      sha256,
      safe: l1Hit.verdict === "SAFE",
      category: l1Hit.category,
      reason: l1Hit.reason,
      cached: true,
    };
  }
  if (l1Hit) l1Cache.delete(docId);

  const l2 = getDefaultL2Store();
  if (l2) {
    try {
      const l2Hit = await l2.get(docId);
      if (isEntryFresh(l2Hit, nowMs)) {
        l1Set(docId, l2Hit);
        console.info(JSON.stringify({ event: "visual_safety_cache_hit", tier: "L2", docId }));
        return {
          url: imageUrl,
          sha256,
          safe: l2Hit.verdict === "SAFE",
          category: l2Hit.category,
          reason: l2Hit.reason,
          cached: true,
        };
      }
    } catch (err: any) {
      console.warn(`[VisualSafetyCache] L2 read failed for ${docId}: ${err?.message || "unknown"}`);
    }
  }

  console.info(JSON.stringify({ event: "visual_safety_cache_miss", docId }));
  return null;
}

export async function setCachedVisualSafetyVerdict(
  imageUrl: string,
  verdict: VisualSafetyVerdict,
  nowMs: number = Date.now(),
): Promise<void> {
  // Never cache transient/unverified errors (429, 5xx, timeout, parse failure).
  if (verdict.category === "UNVERIFIED_SAFETY") return;

  const { docId, normalizedUrl } = buildVisualSafetyCacheKey(imageUrl);
  const entry: VisualSafetyCacheEntry = {
    verdict: verdict.safe ? "SAFE" : "UNSAFE",
    category: verdict.category,
    reason: verdict.reason,
    imageUrl: normalizedUrl,
    policyVersion: VISUAL_SAFETY_POLICY_VERSION,
    checkedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + TTL_MS).toISOString(),
  };

  l1Set(docId, entry);

  const l2 = getDefaultL2Store();
  if (l2) {
    try {
      await l2.set(docId, entry);
    } catch (err: any) {
      console.warn(`[VisualSafetyCache] L2 write failed for ${docId}: ${err?.message || "unknown"}`);
    }
  }
}
