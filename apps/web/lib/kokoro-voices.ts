/**
 * The Kokoro narrator voices ShortForge ships with. Every narrator profile maps
 * onto one of these, and the InstaBox dispatch allowlist accepts only these.
 */
export const KOKORO_NARRATOR_VOICES = [
  "af_heart",
  "af_bella",
  "am_michael",
  "bf_emma",
  "bm_fable",
] as const;

export type KokoroNarratorVoice = (typeof KOKORO_NARRATOR_VOICES)[number];
