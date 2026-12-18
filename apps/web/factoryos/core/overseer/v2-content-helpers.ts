export interface ImageCandidateMeta {
  url: string;
  title?: string;
  tags?: string[];
  categories?: string[];
  alt?: string;
  description?: string;
}

const HARD_SAFETY_BLOCKLIST_18_PLUS = [
  "nsfw", "18\\+", "adult", "nude", "nudity", "naked", "topless", "erotic",
  "porn", "fetish", "sex", "sexy", "sensual", "boudoir", "playboy", "pinup",
  "glamour", "provocative", "cleavage", "seductive", "strip", "stripper",
  "nightclub", "bodypaint", "onlyfans",
];

const HARD_SAFETY_BLOCKLIST_SWIMWEAR = [
  "bikini", "swimsuit", "swimwear", "beachwear", "bathing suit", "lingerie",
  "underwear", "bra", "panties", "thong", "briefs", "boxers", "shirtless",
  "speedo", "sunbathing", "beach party", "pool party", "butt", "booty",
  "torso", "abs", "cheerleader", "cosplay", "fashion shoot", "runway",
  "model posing",
];

const HARD_SAFETY_BLOCKLIST_CROWDS = [
  "fans", "supporters", "spectators", "crowd", "selfie", "posing",
  "couple", "portrait", "festival crowd", "stadium crowd", "parade",
];

export function assertSafeVisualCandidate(
  candidate: ImageCandidateMeta,
): { safe: boolean; reason?: string } {
  const metaText = [
    candidate.title || "",
    ...(Array.isArray(candidate.tags) ? candidate.tags : []),
    ...(Array.isArray(candidate.categories) ? candidate.categories : []),
    candidate.alt || "",
    candidate.description || "",
    candidate.url || "",
  ]
    .join(" ")
    .toLowerCase();

  for (const term of HARD_SAFETY_BLOCKLIST_18_PLUS) {
    if (new RegExp(`\\b${term}\\b`, "i").test(metaText)) {
      return { safe: false, reason: `NSFW_18_PLUS:${term}` };
    }
  }
  for (const term of HARD_SAFETY_BLOCKLIST_SWIMWEAR) {
    if (new RegExp(`\\b${term}\\b`, "i").test(metaText)) {
      return { safe: false, reason: `SWIMWEAR_BEACHWEAR:${term}` };
    }
  }
  for (const term of HARD_SAFETY_BLOCKLIST_CROWDS) {
    if (new RegExp(`\\b${term}\\b`, "i").test(metaText)) {
      return { safe: false, reason: `PEOPLE_CROWD:${term}` };
    }
  }
  return { safe: true };
}

const BANNED_NOISE_TERMS = [
  "pepsi",
  "coca-cola",
  "coke",
  "logo",
  "banner",
  "billboard",
  "portrait",
  "selfie",
  "man",
  "woman",
  "people",
  "crowd",
  "boat",
  "street",
  "shop",
  "car",
  "pdf",
  "djvu",
  "newspaper",
  "clipping",
  "scan",
  "page",
  "book",
  "lesson",
  "class",
  "student",
  "teacher",
  "museum",
  "exhibit",
  "ceremony",
  "conference",
  "event",
  "award",
  "press",
  "stage",
  "audience",
  "couple",
  "posing",
  "smiling",
  "screenshot",
  "timestamp",
  "51:37",
  "broadhurst",
  "miller",
];

const BANNED_URL_PATTERNS = [/archive\.org/i, /\/ia\d{2}/i, /_djvu/i, /newspaper/i];

const TOPIC_STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "into", "about", "that", "this", "what",
  "why", "how", "when", "where", "who", "are", "was", "were", "can", "you",
  "your", "our", "out", "over", "under", "visual", "image", "photo", "scene",
]);

export function extractSubjectTokens(text: string): string[] {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w.length >= 3 && !TOPIC_STOP_WORDS.has(w));
}

export function scoreImageCandidate(
  candidate: ImageCandidateMeta,
  topic: string,
): number {
  if (!assertSafeVisualCandidate(candidate).safe) {
    return -Infinity;
  }

  const topicTokens = Array.from(new Set(extractSubjectTokens(topic)));
  if (topicTokens.length === 0) return 0;

  const topicLower = String(topic || "").toLowerCase();
  const metaText = [
    candidate.title || "",
    ...(Array.isArray(candidate.tags) ? candidate.tags : []),
    candidate.description || "",
    candidate.url || "",
  ]
    .join(" ")
    .toLowerCase();

  for (const pat of BANNED_URL_PATTERNS) {
    if (pat.test(candidate.url || "")) {
      return -1;
    }
  }
  for (const noise of BANNED_NOISE_TERMS) {
    const re = new RegExp(`\\b${noise}\\b`, "i");
    if (re.test(metaText) && !re.test(topicLower)) {
      return -1;
    }
  }

  let score = 0;
  for (const tok of topicTokens) {
    if (metaText.includes(tok)) {
      score += 2;
    } else if (tok.length >= 5 && metaText.includes(tok.slice(0, 5))) {
      score += 1;
    }
  }
  return score;
}

export function selectRelevantImageCandidate(
  candidates: ImageCandidateMeta[],
  topic: string,
  usedUrls: Set<string>,
): string | undefined {
  const scored = candidates
    .filter((c) => c.url && !usedUrls.has(c.url))
    .map((c) => ({ url: c.url, score: scoreImageCandidate(c, topic) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length > 0) {
    return scored[0].url;
  }
  return undefined;
}

const DANGLING_END_RE =
  /(?:\s+(?:the|a|an|and|or|to|of|in|on|at|for|with|is|as|by|from|it's|that's|they're|we're|you're|—|–|-))+$/i;

export function trimWordsCleanly(text: string, maxChars = 42): string {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) {
    return clean.replace(/[,:;.\-—–]+$/, "").trim();
  }
  const sliced = clean.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(" ");
  let out =
    lastSpace >= 12
      ? sliced.slice(0, lastSpace).replace(/[,:;.\-—–]+$/, "").trim()
      : sliced.replace(/[,:;.\-—–]+$/, "").trim();
  out = out.replace(DANGLING_END_RE, "").replace(/[,:;.\-—–]+$/, "").trim();
  return out;
}

const EDITORIAL_HOOK_STATS = [
  "COLD LIGHT",
  "DEEP ABYSS",
  "LIVING GLOW",
  "HIDDEN WORLD",
];

const HISTORY_ERA_HOOKS = [
  "KEY MOMENT",
  "TURNING POINT",
  "FIRST CONTACT",
  "LASTING LEGACY",
];

export function buildEditorialBeatFields(
  mode: "facts" | "history",
  topic: string,
  body: string,
  beatIndex: number,
  purposeHint?: string,
): { stat: string; year: string; era: string; headline: string } {
  const cleanBody = String(body || "").replace(/\s+/g, " ").trim();
  const yearMatch = cleanBody.match(/\b(1[0-9]{3}|20[0-2][0-9])\b/);
  const numMatch = cleanBody.match(
    /\b(\d+(?:\.\d+)?%|\d+(?:,\d{3})+|\d+\s?(?:million|billion|years|km|meters|hours|days))\b/i,
  );

  const stat =
    mode === "history"
      ? yearMatch
        ? `${yearMatch[1]} CE`
        : HISTORY_ERA_HOOKS[beatIndex % HISTORY_ERA_HOOKS.length]
      : numMatch
        ? numMatch[1].toUpperCase()
        : EDITORIAL_HOOK_STATS[beatIndex % EDITORIAL_HOOK_STATS.length];

  const year = mode === "history" ? (yearMatch ? yearMatch[1] : stat) : "";
  const era = mode === "history" ? trimWordsCleanly(topic || "HISTORY", 26).toUpperCase() : "";

  let rawHead = String(purposeHint || "").replace(/\s+/g, " ").trim();
  if (!rawHead || rawHead.toLowerCase() === cleanBody.toLowerCase() || rawHead.length > 42) {
    const firstClause = cleanBody.split(/[,.;:!?—–]+/)[0].trim();
    const clauseWords = firstClause.split(/\s+/).filter(Boolean);
    if (clauseWords.length >= 3 && firstClause.length <= 42 && firstClause.toLowerCase() !== cleanBody.toLowerCase()) {
      rawHead = firstClause;
    } else {
      const naturalWords = cleanBody.replace(/[.!?]+$/, "").split(/\s+/).filter(Boolean);
      const sliceCount = naturalWords.length <= 5 ? Math.max(3, naturalWords.length - 1) : 5;
      rawHead = naturalWords.slice(0, sliceCount).join(" ") || trimWordsCleanly(topic, 38) || "Key Discovery";
    }
  }

  let headline = trimWordsCleanly(rawHead, 42);
  if (headline.toLowerCase() === cleanBody.toLowerCase()) {
    const words = headline.split(/\s+/).filter(Boolean);
    headline = trimWordsCleanly(words.slice(0, Math.max(3, words.length - 1)).join(" "), 42);
  }

  return { stat, year, era, headline };
}
