/**
 * Lightweight deterministic sentiment tags that drive facial expressions.
 * Kept rule-based so every chat response has an expression tag without an extra LLM call.
 */

export type OverseerSentiment = "neutral" | "happy" | "empathetic" | "focused" | "alert";

export interface SentimentInput {
  answer?: string;
  userMessage?: string;
  intent?: string;
  hasActions?: boolean;
  hasErrors?: boolean;
}

export function deriveOverseerSentiment(input: SentimentInput): OverseerSentiment {
  const answer = (input.answer || "").toLowerCase();
  const user = (input.userMessage || "").toLowerCase();
  const intent = (input.intent || "").toUpperCase();

  if (
    input.hasErrors ||
    intent === "CRITICAL" ||
    intent === "WARNING" ||
    intent === "CONCERNED" ||
    /\b(alert|critical|emergency|failure|failed|error|warning|incident|outage)\b/.test(answer)
  ) {
    return "alert";
  }

  if (
    /\b(sorry|apologize|apologise|frustrat|confus|struggl|tired|upset|angry|stuck|worried|anxious)\b/.test(user) ||
    /\b(i understand|i'm sorry|i am sorry|let me help|happy to help)\b/.test(answer)
  ) {
    return "empathetic";
  }

  if (
    intent === "SUCCESS" ||
    intent === "PROUD" ||
    intent === "GREETING" ||
    /\b(thank|thanks|good job|well done|great|congrat)/.test(user) ||
    /\b(welcome|hello|glad|happy|great|excellent|success|succeeded|complete|ready|nominal)\b/.test(answer)
  ) {
    return "happy";
  }

  if (
    input.hasActions ||
    /^(FACTORY_TELEMETRY|VIDEO_CREATION|VIDEO_EDIT|VIDEO_STATUS|RESEARCH|DOCUMENT_LOOKUP|QUOTA|WORKER_STATUS|SYSTEM_STATUS)$/.test(intent) ||
    /\b(telemetry|pipeline|mission|diagnostic|status|floor|queue|render|configur|system)\b/.test(answer)
  ) {
    return "focused";
  }

  return "neutral";
}
