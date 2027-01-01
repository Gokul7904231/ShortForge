import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  assertSafeVisualCandidate,
  selectRelevantImageCandidate,
  type ImageCandidateMeta,
} from "./v2-content-helpers";

export type Floor03FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface Floor03ProviderAttempt {
  provider: string;
  query: string;
  status?: number;
  candidateCount: number;
  error?: string;
}

export interface Floor03ReachabilityResult {
  ok: boolean;
  status?: number;
  mime?: string;
  reason?: string;
}

export interface Floor03ImageResolution {
  url?: string;
  provider?: string;
  query?: string;
  verdict?: { safe: boolean; category: string; reason?: string };
  attempts: Floor03ProviderAttempt[];
  rejections: string[];
}

export interface Floor03MaterializedImage {
  url: string;
  localPath: string;
  bytes: number;
  sha256: string;
  mime: string;
  format: string;
}

export interface Floor03ImageResolutionOptions {
  queryCandidates: string[];
  sceneRelevanceText: string;
  usedUrls: Set<string>;
  rejectedUrls: Set<string>;
  verifySafety: (
    url: string,
    options?: { topic?: string },
  ) => Promise<{ safe: boolean; category: string; reason?: string }>;
  fetchImpl?: Floor03FetchLike;
  openverseFetch?: Floor03FetchLike;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  logger?: (message: string) => void;
}

const MIN_PHYSICAL_IMAGE_BYTES = 64;
const MAX_PHYSICAL_IMAGE_BYTES = 25 * 1024 * 1024;

export function detectFloor03ImageFormat(
  buffer: Buffer,
): { format: string; ext: string; mime: string } | null {
  if (!buffer || buffer.length < 16) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { format: "jpeg", ext: "jpg", mime: "image/jpeg" };
  }
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { format: "png", ext: "png", mime: "image/png" };
  }
  const head6 = buffer.subarray(0, 6).toString("ascii");
  if (head6 === "GIF87a" || head6 === "GIF89a") {
    return { format: "gif", ext: "gif", mime: "image/gif" };
  }
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { format: "webp", ext: "webp", mime: "image/webp" };
  }
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (brand.startsWith("avif") || brand.startsWith("avis")) {
      return { format: "avif", ext: "avif", mime: "image/avif" };
    }
    if (brand.startsWith("heic") || brand.startsWith("heix") || brand.startsWith("mif1")) {
      return { format: "heic", ext: "heic", mime: "image/heic" };
    }
  }
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { format: "bmp", ext: "bmp", mime: "image/bmp" };
  }
  const head = buffer.subarray(0, Math.min(buffer.length, 512)).toString("utf8").trimStart().toLowerCase();
  if (
    head.startsWith("<svg") ||
    ((head.startsWith("<?xml") || head.startsWith("<!--")) && head.includes("<svg"))
  ) {
    return { format: "svg", ext: "svg", mime: "image/svg+xml" };
  }
  return null;
}

export async function materializeFloor03Image(opts: {
  url: string;
  sceneId: string;
  outputDir: string;
  fetchImpl?: Floor03FetchLike;
  timeoutMs?: number;
}): Promise<Floor03MaterializedImage> {
  if (!opts.url || !opts.url.startsWith("https://")) {
    throw new Error("Floor03 media URL must be https://");
  }
  const fetchImpl: Floor03FetchLike =
    opts.fetchImpl || ((input, init) => fetch(input, init));
  const timeoutMs = opts.timeoutMs ?? 15000;
  const res = await fetchWithTimeout(
    fetchImpl,
    opts.url,
    { redirect: "follow", headers: { "User-Agent": COMPLIANT_USER_AGENT } },
    timeoutMs,
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const declaredLength = Number(res.headers.get("content-length") || 0);
  if (declaredLength > MAX_PHYSICAL_IMAGE_BYTES) {
    throw new Error(`image exceeds max size (${declaredLength} bytes)`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < MIN_PHYSICAL_IMAGE_BYTES) {
    throw new Error(`image too small (${buffer.length} bytes)`);
  }
  if (buffer.length > MAX_PHYSICAL_IMAGE_BYTES) {
    throw new Error(`image exceeds max size (${buffer.length} bytes)`);
  }
  const format = detectFloor03ImageFormat(buffer);
  if (!format) throw new Error("unsupported or corrupt image format");
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const safeScene =
    String(opts.sceneId || "scene").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "scene";
  const localPath = path.join(/*turbopackIgnore: true*/ opts.outputDir, `${safeScene}-${sha256.slice(0, 16)}.${format.ext}`);
  await mkdir(/*turbopackIgnore: true*/ opts.outputDir, { recursive: true });
  const tmpPath = `${localPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(/*turbopackIgnore: true*/ tmpPath, buffer);
    await rm(/*turbopackIgnore: true*/ localPath, { force: true });
    await rename(/*turbopackIgnore: true*/ tmpPath, /*turbopackIgnore: true*/ localPath);
  } catch (err) {
    await rm(/*turbopackIgnore: true*/ tmpPath, { force: true }).catch(() => {});
    throw err;
  }
  const fileStat = await stat(/*turbopackIgnore: true*/ localPath);
  if (fileStat.size <= 0 || fileStat.size !== buffer.length) {
    await rm(/*turbopackIgnore: true*/ localPath, { force: true }).catch(() => {});
    throw new Error(`materialized file size mismatch (${fileStat.size} vs ${buffer.length})`);
  }
  return {
    url: opts.url,
    localPath,
    bytes: fileStat.size,
    sha256,
    mime: format.mime,
    format: format.format,
  };
}

export function setFloor03PhysicalMediaProduced(
  handoff: Record<string, any>,
  expectedSceneCount: number,
  resolvedScenes: Array<Record<string, any>>,
  failures: string[] = [],
): boolean {
  const produced =
    expectedSceneCount > 0 &&
    failures.length === 0 &&
    resolvedScenes.length === expectedSceneCount &&
    resolvedScenes.every((scene) => {
      const p = scene?.imagePath;
      const bytes = Number(scene?.imageBytes || 0);
      const sha = String(scene?.imageSha256 || "");
      if (typeof p !== "string" || !p || bytes <= 0 || !/^[a-f0-9]{64}$/i.test(sha)) {
        return false;
      }
      try {
        if (!existsSync(/*turbopackIgnore: true*/ p) || bytes > MAX_PHYSICAL_IMAGE_BYTES) return false;
        const fileStat = statSync(/*turbopackIgnore: true*/ p);
        if (fileStat.size !== bytes) return false;
        const fileBuffer = readFileSync(/*turbopackIgnore: true*/ p);
        if (fileBuffer.length !== bytes || !detectFloor03ImageFormat(fileBuffer)) return false;
        return createHash("sha256").update(fileBuffer).digest("hex") === sha.toLowerCase();
      } catch {
        return false;
      }
    });
  handoff.physicalMediaProduced = produced;
  handoff.physical_media = produced
    ? resolvedScenes.map((s) => ({
        scene_id: s.sceneId,
        url: s.imageUrl,
        local_path: s.imagePath,
        bytes: s.imageBytes,
        sha256: s.imageSha256,
        mime: s.imageMime,
      }))
    : [];
  if (!produced && failures.length > 0) {
    handoff.physical_media_failures = failures.slice(0, 20);
  }
  return produced;
}

export function assertFloor03PhysicalMediaProduced(handoff: Record<string, any>): boolean {
  const physicalMediaProduced = Boolean(handoff?.physicalMediaProduced);
  if (!physicalMediaProduced) {
    const reasons = Array.isArray(handoff?.physical_media_failures)
      ? handoff.physical_media_failures.slice(0, 5).join("; ")
      : "";
    throw new Error(
      `F03_PLAN_ONLY_REJECTED: floor03_asset_realization returned physicalMediaProduced=false; refusing to advance F03 -> F05/F06.${reasons ? ` Reasons: ${reasons}` : ""}`,
    );
  }
  return physicalMediaProduced;
}

const COMPLIANT_USER_AGENT =
  "ShortForge/1.0 (https://shortforge.gokul.software; contact: ops@shortforge.gokul.software)";

const QUERY_NOISE_WORDS = new Set([
  // Articles, prepositions, conjunctions, pronouns, auxiliaries.
  "a", "an", "the", "and", "or", "but", "nor", "if", "then", "than", "so",
  "of", "to", "for", "with", "without", "in", "on", "at", "by", "from",
  "into", "onto", "over", "under", "down", "up", "out", "off", "about",
  "across", "through", "between", "within", "around", "inside", "outside",
  "as", "is", "are", "was", "were", "be", "been", "being", "it", "its",
  "this", "that", "these", "those", "you", "your", "we", "our", "they",
  "their", "he", "she", "his", "her", "who", "what", "which", "when",
  "where", "why", "how", "not", "no", "yes", "can", "will", "just", "very",
  "more", "most", "some", "any", "all", "each", "every", "other", "another",
  "such", "only", "also", "while",
  // Prompt/camera/scene scaffolding that does not help image search.
  "visual", "close", "closeup", "image", "scene", "shot", "clip", "view",
  "looking", "background", "foreground", "cinematic", "archival", "footage",
  "high", "quality", "crisp", "focus", "camera", "photorealistic",
  "realistic", "exploration", "sphere", "render", "style", "dramatic",
  "ultra", "detailed", "4k", "hd", "aspect", "ratio", "resolution", "visuals",
  // Scene-role and action/filler words that produce generic queries.
  "illustrating", "illustrates", "showing", "shows", "displaying",
  "displays", "depicting", "depicts", "appearing", "appears", "featuring",
  "features", "revealing", "reveals", "creates", "creating", "moves",
  "moving", "dives", "dive", "diving", "rapidly", "quickly", "slowly",
  "fast", "paced", "montage", "generic", "blurred", "blur",
  "curiosity", "hook", "intro", "introduction", "outro", "opening",
  "closing", "call", "action", "cta", "final", "score", "scoreboard",
  "conclusion", "reveal", "challenge", "quiz", "trivia",
  // Command/request verbs and abstract visual-card filler.
  "generate", "generates", "generated", "produce", "produces", "produced",
  "attention", "grabbing", "framing", "central", "question", "energetic",
  "zoom", "kinetic", "typography", "highlight", "neon", "imagery",
  "showcasing", "verified", "massive", "numerical", "comparative",
  "statistical", "bleed", "payoff", "engagement", "loop", "card",
]);

const SPACE_SIGNAL_RE =
  /\b(space|cosmos|cosmic|galaxy|galaxies|nebula|nebulas|black\s*holes?|stars?|astronomy|universe|planet|planets|solar\s*system|milky\s*way|supernova|deep\s*space)\b/i;

const TOPIC_TOKEN_NORMALIZATION: Record<string, string> = {
  holes: "hole",
  galaxies: "galaxy",
  nebulas: "nebula",
  nebuale: "nebula",
  stars: "star",
  planets: "planet",
  cameras: "camera",
  spheres: "sphere",
  universes: "universe",
  cosmos: "cosmos",
};

function normalizeTopicToken(token: string): string {
  return TOPIC_TOKEN_NORMALIZATION[token] || token;
}

export function cleanImageSearchKeywords(raw: string): string {
  return extractMeaningfulQueryWords(raw).slice(0, 4).join(" ");
}

const MAX_VISION_CHECKS_PER_QUERY = 4;
const OCEAN_THEME_RE =
  /\b(ocean|trench|marina|mariana|marine|underwater|sea|abyss|submarine|reef|coral)\b/i;
const OCEAN_MISNOMER_RE = /\b(trench|abyss|underwater)\b/i;
const PARIS_LANDMARK_RE = /\b(paris|eiffel|landmark|monument)\b/i;
const HERO_SCENE_PROMPT_RE =
  /\b(curiosity hook|opening hook|intro|introduction|outro|call to action|cta|final score|score reveal|closing|conclusion|payoff)\b/i;
const HERO_SCENE_ROLE_RE =
  /\b(hook|intro|introduction|outro|cta|closing|conclusion|payoff)\b/i;
const TOPIC_COMMAND_NOISE_WORDS = new Set([
  "generate", "generates", "generated", "produce", "produces", "produced",
  "create", "creates", "created", "make", "makes", "build", "builds",
  "video", "videos", "short", "shorts", "factory", "job", "jobs",
]);
const ABSTRACT_FALLBACK_STOP_WORDS = new Set([
  "history", "origin", "origins", "evolution", "story", "stories", "facts",
  "mystery", "secret", "amazing", "modern",
]);

const NON_PHOTO_MEDIA_RE =
  /\b(animated\s+diagrams?|diagrams?|schematics?|infographics?|charts?|vectors?|illustrations?|cliparts?|cartoons?|3d\s+renders?)\b/gi;

function extractMeaningfulQueryWords(raw: string): string[] {
  return String(raw || "")
    .toLowerCase()
    .replace(NON_PHOTO_MEDIA_RE, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !QUERY_NOISE_WORDS.has(w))
    .map(normalizeTopicToken);
}

function extractTopicQueryWords(topic: string): string[] {
  return extractMeaningfulQueryWords(topic).filter(
    (w) => !TOPIC_COMMAND_NOISE_WORDS.has(w) && !ABSTRACT_FALLBACK_STOP_WORDS.has(w),
  );
}

function extractPromptQueryWords(promptText: string): string[] {
  return extractMeaningfulQueryWords(promptText).filter(
    (w) => !ABSTRACT_FALLBACK_STOP_WORDS.has(w),
  );
}

function normalizeContextWords(words: string[], combined: string): string[] {
  const oceanTrench = OCEAN_THEME_RE.test(combined) && OCEAN_MISNOMER_RE.test(combined);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const word of words) {
    const normalized =
      oceanTrench && (word === "marina" || word === "mariana") ? "ocean" : word;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function isGroundedFloor03Query(query: string): boolean {
  return extractMeaningfulQueryWords(query).length >= 2;
}

function uniqueGroundedFloor03Queries(queries: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of queries) {
    const query = String(raw || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!query || seen.has(query) || !isGroundedFloor03Query(query)) continue;
    seen.add(query);
    out.push(query);
  }
  return out;
}

function isHeroFloor03Scene(promptText: string, sceneRole?: string): boolean {
  return (
    HERO_SCENE_PROMPT_RE.test(promptText) ||
    HERO_SCENE_ROLE_RE.test(String(sceneRole || "").toLowerCase())
  );
}

function buildTopicGroundedPhrase(topicWords: string[], combined: string): string {
  if (topicWords.length === 0) return "";
  if (
    topicWords.length === 1 &&
    PARIS_LANDMARK_RE.test(combined) &&
    topicWords[0] === "paris"
  ) {
    return "paris landmark";
  }
  if (topicWords.length >= 2) {
    const phrase = topicWords.slice(0, 3).join(" ");
    return phrase === "ocean trench" ? "deep ocean trench" : phrase;
  }
  const only = topicWords[0];
  if (OCEAN_THEME_RE.test(combined)) return `${only} underwater`;
  if (SPACE_SIGNAL_RE.test(combined)) return `${only} space`;
  if (PARIS_LANDMARK_RE.test(combined)) return `${only} landmark`;
  return `${only} ${only.includes("landscape") ? "scenery" : "landscape"}`;
}

function buildPromptSubjectQueries(promptWords: string[]): string[] {
  if (promptWords.length < 2) return [];
  return [2, 3, 4]
    .filter((n) => promptWords.length >= n)
    .map((n) => promptWords.slice(0, n).join(" "));
}

function buildCueGroundedQueries(combined: string): string[] {
  const out: string[] = [];
  if (/\bblack\s*holes?\b/i.test(combined)) out.push("black hole");
  if (/\bsolar\s*system\b/i.test(combined)) out.push("solar system");
  if (/\bmilky\s*way\b/i.test(combined)) out.push("milky way");
  if (/\bdark\s*matter\b/i.test(combined)) out.push("dark matter");
  if (/\bevent\s*horizon\b/i.test(combined)) out.push("event horizon");
  if (/\bdeep\s*space\b/i.test(combined)) out.push("deep space");
  if (OCEAN_THEME_RE.test(combined)) {
    out.push("deep ocean trench", "underwater abyss", "deep ocean underwater");
  }
  if (PARIS_LANDMARK_RE.test(combined)) {
    out.push("paris landmark", "paris architecture");
  }
  if (SPACE_SIGNAL_RE.test(combined)) {
    out.push("deep space galaxy", "cosmic nebula stars");
  }
  return out;
}

function buildBroadPhotoFallbacks(
  topicWords: string[],
  promptWords: string[],
  combined: string,
): string[] {
  if (OCEAN_THEME_RE.test(combined)) {
    return ["deep ocean underwater photography", "dark sea underwater"];
  }
  if (SPACE_SIGNAL_RE.test(combined)) {
    return ["deep space photography", "cosmic nebula nature"];
  }
  if (PARIS_LANDMARK_RE.test(combined)) {
    return ["paris landmark photography", "paris architecture landscape"];
  }
  if (topicWords.length >= 2) {
    const base = topicWords.slice(0, 2).join(" ");
    return [`${base} photography`, `${base} landscape nature`];
  }
  if (topicWords.length === 1) {
    const base = `${topicWords[0]} landscape`;
    return [`${base} photography`, `${base} nature`];
  }
  if (promptWords.length >= 2) {
    const base = promptWords.slice(0, 2).join(" ");
    return [`${base} photography`, `${base} landscape nature`];
  }
  if (promptWords.length === 1) {
    const base = `${promptWords[0]} landscape`;
    return [`${base} photography`, `${base} nature`];
  }
  return ["nature landscape photography", "scenic nature landscape"];
}

export function buildSubjectFallbacks(
  promptText: string,
  topic: string,
  sceneRole?: string,
): string[] {
  const combined = `${topic} ${promptText}`.toLowerCase();
  const topicWords = normalizeContextWords(extractTopicQueryWords(topic), combined);
  const promptWords = normalizeContextWords(extractPromptQueryWords(promptText), combined);
  const topicPhrase = buildTopicGroundedPhrase(topicWords, combined);
  const cueQueries = buildCueGroundedQueries(combined);
  const hero = isHeroFloor03Scene(promptText, sceneRole);
  // INTRO/OUTRO hero scenes lead with the mission topic rather than prompt filler.
  const promptQueries =
    hero && topicWords.length > 0 ? [] : buildPromptSubjectQueries(promptWords);
  const specific = hero
    ? [topicPhrase, ...cueQueries, ...promptQueries]
    : [...promptQueries, topicPhrase, ...cueQueries];
  return uniqueGroundedFloor03Queries([
    ...specific,
    ...buildBroadPhotoFallbacks(topicWords, promptWords, combined),
  ]);
}

export function buildFloor03QueryCandidates(params: {
  promptText: string;
  topic: string;
  sceneRole?: string;
}): string[] {
  return buildSubjectFallbacks(params.promptText, params.topic, params.sceneRole);
}

class ProviderHttpError extends Error {
  status: number;

  constructor(status: number, message?: string) {
    super(message || `HTTP ${status}`);
    this.name = "ProviderHttpError";
    this.status = status;
  }
}

function isValidHttpsImage(u: unknown): u is string {
  return typeof u === "string" && u.startsWith("https://") && !/\s/.test(u);
}

function stripHtml(s: unknown): string {
  return String(s || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

async function readJsonOrThrow(res: Response, provider: string): Promise<any> {
  if (!res.ok) {
    throw new ProviderHttpError(res.status, `${provider} HTTP ${res.status}`);
  }
  try {
    return await res.json();
  } catch (err: any) {
    throw new Error(`${provider} JSON parse failed: ${err?.message || "unknown"}`);
  }
}

async function fetchWithTimeout(
  fetchImpl: Floor03FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`timeout after ${timeoutMs}ms`));
      }, timeoutMs);
    });
    return await Promise.race([
      fetchImpl(url, { ...init, signal: controller.signal }),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function probeImageReachability(
  url: string,
  options?: { fetchImpl?: Floor03FetchLike; timeoutMs?: number },
): Promise<Floor03ReachabilityResult> {
  if (!url.startsWith("https://")) {
    return { ok: false, reason: "NON_HTTPS" };
  }
  const fetchImpl: Floor03FetchLike =
    options?.fetchImpl || ((input, init) => fetch(input, init));
  const timeoutMs = options?.timeoutMs ?? 2500;

  const request = async (init: RequestInit): Promise<Response> => {
    return fetchWithTimeout(
      fetchImpl,
      url,
      {
        redirect: "follow",
        headers: {
          "User-Agent": COMPLIANT_USER_AGENT,
          ...(init.headers as Record<string, string> | undefined),
        },
        ...init,
      },
      timeoutMs,
    );
  };

  let res: Response;
  let method: "HEAD" | "GET" = "HEAD";
  try {
    res = await request({ method: "HEAD" });
    if (res.status === 403 || res.status === 405) {
      method = "GET";
      res = await request({ method: "GET", headers: { Range: "bytes=0-0" } });
    }
  } catch (err: any) {
    return { ok: false, reason: `${method} ${err?.message || "fetch_error"}` };
  }

  if (res.status < 200 || res.status >= 300) {
    return { ok: false, status: res.status, reason: `${method} HTTP_${res.status}` };
  }

  const mime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  try {
    if (method === "GET") await (res as any).body?.cancel?.();
  } catch {}
  if (!mime.startsWith("image/")) {
    return {
      ok: false,
      status: res.status,
      mime,
      reason: `MIME_REJECTED:${mime || "none"}`,
    };
  }
  return { ok: true, status: res.status, mime };
}

function buildProviders(
  opts: Floor03ImageResolutionOptions,
  fetchImpl: Floor03FetchLike,
  openverseFetch: Floor03FetchLike,
): Array<{ id: string; search: (q: string) => Promise<ImageCandidateMeta[]> }> {
  const env = opts.env || process.env;
  const timeoutMs = opts.timeoutMs ?? 8000;

  const searchPexels = async (q: string): Promise<ImageCandidateMeta[]> => {
    const apiKey = (env.PEXELS_API_KEY || "").trim();
    if (!apiKey) return [];
    const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=15&orientation=landscape`;
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      { headers: { Authorization: apiKey, "User-Agent": COMPLIANT_USER_AGENT } },
      timeoutMs,
    );
    const data = await readJsonOrThrow(res, "pexels");
    const out: ImageCandidateMeta[] = [];
    for (const p of (data?.photos || []) as any[]) {
      const imgUrl = p?.src?.large2x || p?.src?.large || p?.src?.original;
      if (!isValidHttpsImage(imgUrl)) continue;
      out.push({
        url: imgUrl,
        title: String(p?.alt || p?.photographer || ""),
        description: String(p?.alt || ""),
      });
    }
    return out;
  };

  const searchPixabay = async (q: string): Promise<ImageCandidateMeta[]> => {
    const apiKey = (env.PIXABAY_API_KEY || "").trim();
    if (!apiKey) return [];
    const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&image_type=photo&safesearch=true&per_page=15`;
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      { headers: { "User-Agent": COMPLIANT_USER_AGENT } },
      timeoutMs,
    );
    const data = await readJsonOrThrow(res, "pixabay");
    const out: ImageCandidateMeta[] = [];
    for (const h of (data?.hits || []) as any[]) {
      const imgUrl = h?.largeImageURL || h?.webformatURL;
      if (!isValidHttpsImage(imgUrl)) continue;
      out.push({
        url: imgUrl,
        title: String(h?.tags || ""),
        tags: String(h?.tags || "").split(",").map((t) => t.trim()).filter(Boolean),
        description: String(h?.tags || ""),
      });
    }
    return out;
  };

  const searchUnsplash = async (q: string): Promise<ImageCandidateMeta[]> => {
    const apiKey = (env.UNSPLASH_ACCESS_KEY || env.UNSPLASH_API_KEY || "").trim();
    if (!apiKey) return [];
    const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(q)}&per_page=15&orientation=landscape`;
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        headers: {
          Authorization: `Client-ID ${apiKey}`,
          "User-Agent": COMPLIANT_USER_AGENT,
        },
      },
      timeoutMs,
    );
    const data = await readJsonOrThrow(res, "unsplash");
    const out: ImageCandidateMeta[] = [];
    for (const r of (data?.results || []) as any[]) {
      const imgUrl = r?.urls?.regular || r?.urls?.full || r?.urls?.raw;
      if (!isValidHttpsImage(imgUrl)) continue;
      out.push({
        url: imgUrl,
        title: String(r?.alt_description || r?.description || ""),
        description: String(r?.description || r?.alt_description || ""),
      });
    }
    return out;
  };

  const searchOpenverse = async (q: string): Promise<ImageCandidateMeta[]> => {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=15&category=photograph&mature=false`;
    const res = await fetchWithTimeout(
      openverseFetch,
      url,
      { headers: { "User-Agent": COMPLIANT_USER_AGENT } },
      timeoutMs,
    );
    const data = await readJsonOrThrow(res, "openverse");
    const out: ImageCandidateMeta[] = [];
    for (const r of (data?.results || []) as any[]) {
      if (!isValidHttpsImage(r?.url)) continue;
      const tags = Array.isArray(r?.tags)
        ? r.tags.map((t: any) => (typeof t === "string" ? t : String(t?.name || ""))).filter(Boolean)
        : [];
      out.push({
        url: r.url,
        title: String(r?.title || ""),
        tags,
        description: stripHtml(r?.description || r?.alt_text || ""),
      });
    }
    return out;
  };

  const searchWikimedia = async (q: string): Promise<ImageCandidateMeta[]> => {
    const safeQ = `${q} -bikini -swimwear -lingerie -nsfw -nude`;
    const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(safeQ)}&gsrlimit=15&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1280`;
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      { headers: { "User-Agent": COMPLIANT_USER_AGENT } },
      timeoutMs,
    );
    const data = await readJsonOrThrow(res, "wikimedia");
    const pages = data?.query?.pages || {};
    const out: ImageCandidateMeta[] = [];
    for (const p of Object.values(pages) as any[]) {
      const imgUrl = p?.imageinfo?.[0]?.thumburl || p?.imageinfo?.[0]?.url;
      if (!isValidHttpsImage(imgUrl)) continue;
      const meta = p?.imageinfo?.[0]?.extmetadata || {};
      out.push({
        url: imgUrl,
        title: String(p?.title || ""),
        description: stripHtml(meta?.ImageDescription?.value || meta?.ObjectName?.value || ""),
      });
    }
    return out;
  };

  const searchCurated = async (q: string): Promise<ImageCandidateMeta[]> => {
    const manifestUrl = (
      env.FLOOR03_CURATED_IMAGE_LIBRARY_URL ||
      env.CURATED_IMAGE_LIBRARY_URL ||
      ""
    ).trim();
    if (!manifestUrl) return [];
    const res = await fetchWithTimeout(
      fetchImpl,
      manifestUrl,
      { headers: { "User-Agent": COMPLIANT_USER_AGENT } },
      timeoutMs,
    );
    const data = await readJsonOrThrow(res, "curated");
    const rawItems: any[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.items)
        ? data.items
        : [];
    const queryTokens = cleanImageSearchKeywords(q).split(/\s+/).filter(Boolean);
    const out: ImageCandidateMeta[] = [];
    for (const item of rawItems) {
      const imgUrl = typeof item === "string" ? item : item?.url;
      if (!isValidHttpsImage(imgUrl)) continue;
      const title = typeof item === "string" ? "" : String(item?.title || "");
      const tags = typeof item === "string" ? [] : Array.isArray(item?.tags) ? item.tags : [];
      const haystack = `${title} ${tags.join(" ")} ${String(item?.topic || "")}`.toLowerCase();
      if (
        queryTokens.length > 0 &&
        !queryTokens.some((tok) => haystack.includes(tok))
      ) {
        continue;
      }
      out.push({ url: imgUrl, title, tags, description: title });
    }
    return out;
  };

  // Keyless last-resort fallback so F03 never depends on paid stock keys.
  const searchPicsum = async (q: string): Promise<ImageCandidateMeta[]> => {
    const seedBase = createHash("sha1").update(q).digest("hex").slice(0, 12);
    const label = `${cleanImageSearchKeywords(q) || "scenic"} scenery landscape`;
    return [0, 1, 2, 3].map((i) => ({
      url: `https://picsum.photos/seed/sf-${seedBase}-${i}/1280/720`,
      title: label,
      tags: label.split(/\s+/).filter(Boolean),
      description: label,
    }));
  };

  const providers: Array<{ id: string; search: (q: string) => Promise<ImageCandidateMeta[]> }> = [];
  if ((env.PEXELS_API_KEY || "").trim()) providers.push({ id: "pexels", search: searchPexels });
  if ((env.PIXABAY_API_KEY || "").trim()) providers.push({ id: "pixabay", search: searchPixabay });
  if ((env.UNSPLASH_ACCESS_KEY || env.UNSPLASH_API_KEY || "").trim()) {
    providers.push({ id: "unsplash", search: searchUnsplash });
  }
  providers.push(
    { id: "openverse", search: searchOpenverse },
    { id: "wikimedia", search: searchWikimedia },
  );
  if ((env.FLOOR03_CURATED_IMAGE_LIBRARY_URL || env.CURATED_IMAGE_LIBRARY_URL || "").trim()) {
    providers.push({ id: "curated", search: searchCurated });
  }
  // Never feed random picsum.photos images into subject-matched Vision Safety checks.
  return providers;
}

const NON_PHOTO_NOISE_RE =
  /\b(conventional signs|map|chart|diagram|timeline|newspaper|clipping|scan|page|book|manuscript|coin|medal|logo|banner|screenshot|exhibit|ceremony|conference|selfie|watermark)\b/i;

export function isNonPhotoMetadataNoise(candidate: ImageCandidateMeta): boolean {
  const hay = `${candidate.url || ""} ${candidate.title || ""} ${candidate.description || ""} ${(candidate.tags || []).join(" ")}`;
  return NON_PHOTO_NOISE_RE.test(hay);
}

/**
 * Zero-API document-scan pixel rejector: rejects tiny/extreme-aspect images and
 * bright low-saturation parchment/paper scans (>45% paper pixels).
 */
export async function rejectDocumentScanPixels(buffer: Buffer): Promise<{ ok: boolean; reason?: string }> {
  try {
    const sharpMod = (await import("sharp")).default;
    const img = sharpMod(buffer);
    const meta = await img.metadata();
    const w = meta.width || 0;
    const h = meta.height || 0;
    if (w < 720 || h < 720) {
      return { ok: false, reason: `LOW_RES:${w}x${h}` };
    }
    const aspect = w / h;
    if (aspect > 2.6 || aspect < 0.35) {
      return { ok: false, reason: `EXTREME_ASPECT:${aspect.toFixed(2)}` };
    }
    const { data, info } = await img
      .resize(64, 64, { fit: "cover" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let paperPixels = 0;
    const total = info.width * info.height;
    for (let i = 0; i < data.length; i += 3) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum > 205 && sat < 35) paperPixels++;
    }
    if (total > 0 && paperPixels / total > 0.45) {
      return { ok: false, reason: `DOCUMENT_SCAN_PAPER:${Math.round((paperPixels / total) * 100)}%` };
    }
    return { ok: true };
  } catch {
    // Non-decodable buffers are rejected downstream by detectFloor03ImageFormat.
    return { ok: true };
  }
}

export async function resolveFloor03PhotographicImage(
  opts: Floor03ImageResolutionOptions,
): Promise<Floor03ImageResolution> {
  const fetchImpl: Floor03FetchLike = opts.fetchImpl || ((input, init) => fetch(input, init));
  const openverseFetch: Floor03FetchLike =
    opts.openverseFetch || opts.fetchImpl || ((input, init) => fetch(input, init));
  const timeoutMs = opts.timeoutMs ?? 2500;
  const logger = opts.logger || ((msg: string) => console.warn(msg));
  const attempts: Floor03ProviderAttempt[] = [];
  const rejections: string[] = [];
  const providers = buildProviders(opts, fetchImpl, openverseFetch);

  const logRejection = (msg: string) => {
    rejections.push(msg);
    logger(`[Overseer Floor03][Reject] ${msg}`);
  };

  for (const query of opts.queryCandidates) {
    for (const provider of providers) {
      let candidates: ImageCandidateMeta[];
      try {
        candidates = await provider.search(query);
        attempts.push({
          provider: provider.id,
          query,
          status: 200,
          candidateCount: candidates.length,
        });
        logger(
          `[Overseer Floor03][${provider.id}] query="${query}" status=200 candidates=${candidates.length}`,
        );
      } catch (err: any) {
        const status = typeof err?.status === "number" ? err.status : undefined;
        const message = String(err?.message || err || "unknown_error");
        attempts.push({
          provider: provider.id,
          query,
          status,
          candidateCount: 0,
          error: message,
        });
        logger(
          `[Overseer Floor03][${provider.id}] query="${query}" status=${status ?? "ERROR"} error="${message}"`,
        );
        continue;
      }

      const safeCandidates = candidates.filter((candidate) => {
        if (isNonPhotoMetadataNoise(candidate)) {
          logRejection(`${provider.id}:${candidate.url}:NON_PHOTO_METADATA`);
          return false;
        }
        const safety = assertSafeVisualCandidate(candidate);
        if (!safety.safe) {
          logRejection(`${provider.id}:${candidate.url}:${safety.reason || "UNSAFE_METADATA"}`);
          return false;
        }
        return true;
      });
      if (safeCandidates.length === 0) continue;

      const rankedUrls: string[] = [];
      const localUsed = new Set<string>([
        ...opts.usedUrls,
        ...opts.rejectedUrls,
      ]);
      for (let i = 0; i < Math.min(8, safeCandidates.length); i++) {
        const match = selectRelevantImageCandidate(
          safeCandidates,
          opts.sceneRelevanceText,
          localUsed,
        );
        if (!match) break;
        rankedUrls.push(match);
        localUsed.add(match);
      }
      if (rankedUrls.length === 0) {
        logRejection(`${provider.id}: query="${query}" had ${safeCandidates.length} safe candidates but none relevant`);
        continue;
      }

      const probeResults = await Promise.all(
        rankedUrls.map(async (url) => ({
          url,
          probe: await probeImageReachability(url, { fetchImpl, timeoutMs }),
        })),
      );
      const reachableUrls: string[] = [];
      for (const { url, probe } of probeResults) {
        if (probe.ok) {
          reachableUrls.push(url);
          logger(
            `[Overseer Floor03][Reachability] url="${url}" status=${probe.status ?? "OK"} mime=${probe.mime || "unknown"} result=OK`,
          );
        } else {
          opts.rejectedUrls.add(url);
          logRejection(
            `${provider.id}:${url}:REACHABILITY:${probe.reason || "unreachable"}${probe.status ? ` (HTTP ${probe.status})` : ""}`,
          );
        }
      }
      if (reachableUrls.length === 0) continue;

      let visionChecks = 0;
      for (const url of reachableUrls) {
        if (visionChecks >= MAX_VISION_CHECKS_PER_QUERY) break;
        visionChecks++;
        let verdict = await opts.verifySafety(url, { topic: opts.sceneRelevanceText });
        if (!verdict.safe && /429/.test(String(verdict.reason || ""))) {
          const delayMs = 350 + Math.floor(Math.random() * 300);
          await new Promise((r) => setTimeout(r, delayMs));
          verdict = await opts.verifySafety(url, { topic: opts.sceneRelevanceText });
        }
        if (verdict.safe) {
          return {
            url,
            provider: provider.id,
            query,
            verdict: {
              safe: verdict.safe,
              category: verdict.category,
              reason: verdict.reason,
            },
            attempts,
            rejections,
          };
        }
        opts.rejectedUrls.add(url);
        logRejection(
          `${provider.id}:${url}:SAFETY:${verdict.category}:${verdict.reason || "rejected"}`,
        );
      }
    }
  }

  return { attempts, rejections };
}
