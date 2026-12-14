/**
 * Single source of truth for the TTS stage deadline the mission runner ships to
 * the Python worker as `ttsTimeoutSeconds`. Python uses it verbatim and never
 * re-derives it (see create_short._resolve_tts_timeout).
 *
 * Derivation: estimated narration audio (~2.5 words/s) × the measured worst
 * warm wall/audio ratio (Kokoro 0.85) + startup, floored and bounded by the
 * content-phase cap.
 */
export const DEFAULT_CONTENT_BUDGET_MS = 90_000;

export function stageTtsTimeoutSeconds(
  scriptText: string,
  contentBudgetMs: number = DEFAULT_CONTENT_BUDGET_MS,
): number {
  const words = scriptText.trim().split(/\s+/).filter(Boolean).length || 1;
  const estimatedAudioSeconds = words / 2.5;
  const raw = 2 + 0.85 * estimatedAudioSeconds;
  return Math.max(5, Math.min(raw, contentBudgetMs / 1000));
}