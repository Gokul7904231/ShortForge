/**
 * Single source of truth for the TTS stage deadline the mission runner ships to
 * the Python worker as `ttsTimeoutSeconds`. Python uses it verbatim and never
 * re-derives it (see create_short._resolve_tts_timeout).
 *
 * The audio length used here is an ESTIMATE (words / ~2.5 wps) from the script
 * text. It exists ONLY to size a guardrail deadline. It MUST NOT be used for
 * caption timing or any sync — captions use real word-level alignment.
 *
 * `ratio` is engine-selected from MEASURED warm wall/audio values:
 *   Piper 0.08-0.10, Kokoro 0.79-0.85  (upper bound used for headroom).
 *
 * `contentBudgetMs` is in MILLISECONDS; the cap is divided by 1000 to seconds.
 */
export const DEFAULT_CONTENT_BUDGET_MS = 90_000;

export type TtsEngine = "piper" | "kokoro";

/** Upper bound of the measured warm wall/audio ratio, per engine. */
export const MEASURED_WALL_AUDIO_RATIO: Record<TtsEngine, number> = {
  piper: 0.1, // measured 0.08-0.10
  kokoro: 0.85, // measured 0.79-0.85
};

const STARTUP_SECONDS = 2;
const FLOOR_SECONDS = 5;
const WORDS_PER_SECOND_ESTIMATE = 2.5; // ESTIMATE for guardrail sizing only

export function stageTtsTimeoutSeconds(
  scriptText: string,
  engine: TtsEngine = "kokoro",
  contentBudgetMs: number = DEFAULT_CONTENT_BUDGET_MS,
): number {
  const words = scriptText.trim().split(/\s+/).filter(Boolean).length || 1;
  const estimatedAudioSeconds = words / WORDS_PER_SECOND_ESTIMATE;
  const raw = STARTUP_SECONDS + MEASURED_WALL_AUDIO_RATIO[engine] * estimatedAudioSeconds;
  return Math.max(FLOOR_SECONDS, Math.min(raw, contentBudgetMs / 1000));
}