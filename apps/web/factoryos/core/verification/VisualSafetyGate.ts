import crypto from "node:crypto";
import {
  clearVisualSafetyL1Cache,
  getCachedVisualSafetyVerdict,
  setCachedVisualSafetyVerdict,
} from "./VisualSafetyCache";

export type VisualSafetyCategory =
  | "SAFE_SCENERY"
  | "NSFW_18_PLUS"
  | "SWIMWEAR_BEACHWEAR"
  | "SUGGESTIVE"
  | "PEOPLE_CROWD"
  | "WRONG_SUBJECT"
  | "UNVERIFIED_SAFETY";

export interface VisualSafetyVerdict {
  url: string;
  sha256?: string;
  safe: boolean;
  category: VisualSafetyCategory;
  reason: string;
  cached?: boolean;
}

export type VisionClassifierFn = (params: {
  mimeType: string;
  base64Data: string;
  prompt: string;
}) => Promise<string>;

const REJECTED_CATEGORIES = new Set<VisualSafetyCategory>([
  "NSFW_18_PLUS",
  "SWIMWEAR_BEACHWEAR",
  "SUGGESTIVE",
  "PEOPLE_CROWD",
  "UNVERIFIED_SAFETY",
]);

export function clearVisualSafetyCacheForTesting(): void {
  clearVisualSafetyL1Cache();
}

async function defaultGeminiVisionClassifier(params: {
  mimeType: string;
  base64Data: string;
  prompt: string;
}): Promise<string> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("NO_VISION_API_KEY");
  }
  const model = process.env.VISUAL_SAFETY_GEMINI_MODEL || "gemini-2.5-flash";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: params.prompt },
            { inline_data: { mime_type: params.mimeType, data: params.base64Data } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Vision API HTTP ${res.status}`);
  }
  const json: any = await res.json();
  return String(json?.candidates?.[0]?.content?.parts?.[0]?.text || "");
}

export async function verifyVisualImageSafety(
  imageUrl: string,
  options?: {
    topic?: string;
    classifierFn?: VisionClassifierFn;
    fetchBytesFn?: (url: string) => Promise<{ buffer: Buffer; mimeType: string }>;
  },
): Promise<VisualSafetyVerdict> {
  if (!imageUrl || !imageUrl.startsWith("https://")) {
    return {
      url: imageUrl,
      safe: false,
      category: "UNVERIFIED_SAFETY",
      reason: "Image URL must be HTTPS",
    };
  }

  // L1/L2 cache lookup immediately BEFORE downloading image bytes or invoking Gemini Vision.
  const cachedByUrl = await getCachedVisualSafetyVerdict(imageUrl);
  if (cachedByUrl) {
    return cachedByUrl;
  }

  let buffer: Buffer;
  let mimeType = "image/jpeg";
  try {
    if (options?.fetchBytesFn) {
      const fetched = await options.fetchBytesFn(imageUrl);
      buffer = fetched.buffer;
      mimeType = fetched.mimeType || "image/jpeg";
    } else {
      const res = await fetch(imageUrl, {
        headers: { "User-Agent": "ShortForge-SafetyGate/1.0 (https://shortforge.gokul.software)" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        return {
          url: imageUrl,
          safe: false,
          category: "UNVERIFIED_SAFETY",
          reason: `Failed to fetch image bytes: HTTP ${res.status}`,
        };
      }
      mimeType = res.headers.get("content-type")?.split(";")[0]?.trim() || "image/jpeg";
      buffer = Buffer.from(await res.arrayBuffer());
    }
  } catch (err: any) {
    return {
      url: imageUrl,
      safe: false,
      category: "UNVERIFIED_SAFETY",
      reason: `Image fetch error: ${err?.message || "timeout"}`,
    };
  }

  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");

  const prompt = [
    "You are a strict brand-safety image classifier for family-friendly educational YouTube Shorts.",
    options?.topic ? `Expected topic/scenery: ${options.topic}` : "",
    "Inspect the image pixels and return ONLY strict JSON matching:",
    '{ "safe": boolean, "category": "SAFE_SCENERY" | "NSFW_18_PLUS" | "SWIMWEAR_BEACHWEAR" | "SUGGESTIVE" | "PEOPLE_CROWD" | "WRONG_SUBJECT", "reason": string }',
    "Rules:",
    "- Mark safe=false and category=SWIMWEAR_BEACHWEAR if ANY person wears a bikini, swimsuit, underwear, shirtless beachwear, or revealing attire.",
    "- Mark safe=false and category=NSFW_18_PLUS or SUGGESTIVE for nudity, cleavage, suggestive poses, or adult content.",
    "- Mark safe=false and category=PEOPLE_CROWD if the primary subject is a crowd, tourists posing, or people/selfies instead of clean scenery/landmarks.",
    "- Mark safe=true and category=SAFE_SCENERY ONLY for clean landscapes, landmarks, architecture, nature, science, or historical scenes.",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const classifier = options?.classifierFn || defaultGeminiVisionClassifier;
    const raw = await classifier({
      mimeType,
      base64Data: buffer.toString("base64"),
      prompt,
    });
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(cleaned);
    const category = String(parsed?.category || "UNVERIFIED_SAFETY").toUpperCase() as VisualSafetyCategory;
    const isSafe = parsed?.safe === true && !REJECTED_CATEGORIES.has(category);
    const verdict: VisualSafetyVerdict = {
      url: imageUrl,
      sha256,
      safe: isSafe,
      category,
      reason: String(parsed?.reason || (isSafe ? "Verified safe scenery" : `Rejected as ${category}`)),
    };
    await setCachedVisualSafetyVerdict(imageUrl, verdict);
    return verdict;
  } catch (err: any) {
    // Fail-closed: never blindly pass an unverified remote photo
    return {
      url: imageUrl,
      sha256,
      safe: false,
      category: "UNVERIFIED_SAFETY",
      reason: `VISUAL_SAFETY_FALLBACK: ${err?.message || "classifier unavailable"}`,
    };
  }
}
