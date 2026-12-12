export type TopicDedupe = "allow" | "strict";

// Quiz and educational shorts are regenerated on demand, so re-planning the same
// topic is legitimate. Documentaries keep strict dedupe so the same video is not
// published twice.
const REGENERABLE_CONTENT_TYPES = new Set(["QUIZ_SHORTS", "EDUCATION_SHORTS"]);

export function resolveTopicDedupe(
  contentType?: string | null,
  explicit?: unknown,
): TopicDedupe {
  if (explicit === "allow" || explicit === "strict") return explicit;
  return REGENERABLE_CONTENT_TYPES.has(String(contentType || "").trim().toUpperCase())
    ? "allow"
    : "strict";
}
