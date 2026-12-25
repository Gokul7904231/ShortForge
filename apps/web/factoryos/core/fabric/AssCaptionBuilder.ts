/**
 * Deterministic ASS karaoke caption generator for ShortForge 1080x1920 Shorts.
 * Output stays strictly inside YouTube Shorts mobile safe zones (MarginV: 340).
 */

export interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
}

export interface AssCaptionInput {
  narrationText: string;
  durationSeconds: number;
  words?: WordTimestamp[];
  fontName?: string;
}

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function sanitizeAssText(text: string): string {
  return String(text || "").replace(/[{}]/g, "").replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
}

export function buildAssCaptions(input: AssCaptionInput): string {
  const clean = sanitizeAssText(input.narrationText);
  const tokens = clean.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    throw new Error("RENDER_CAPTIONS_MISSING: narrationText produced zero tokens");
  }
  const duration = Math.max(0.5, Number(input.durationSeconds) || 1);
  const fontName = input.fontName || "Bricolage Grotesque";

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: ShortForgeKaraoke,${fontName},62,&H00FFFF00,&H00FFFFFF,&H00080C18,&H80060A14,-1,0,0,0,100,100,1,0,1,5,3,2,72,72,340,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  // Chunk into punchy 2-4 word display lines.
  const chunkSize = 3;
  const events: string[] = [];
  const totalWords = tokens.length;
  const wordDurSec = duration / totalWords;

  for (let i = 0; i < totalWords; i += chunkSize) {
    const chunk = tokens.slice(i, i + chunkSize);
    const startSec = i * wordDurSec;
    const endSec = Math.min(duration, (i + chunk.length) * wordDurSec);
    const csPerWord = Math.max(5, Math.round(((endSec - startSec) / chunk.length) * 100));
    const karaoke = chunk.map((w) => `{\\k${csPerWord}}${w}`).join(" ");
    events.push(
      `Dialogue: 0,${formatAssTime(startSec)},${formatAssTime(endSec)},ShortForgeKaraoke,,0,0,0,,${karaoke}`,
    );
  }

  if (events.length === 0) {
    throw new Error("RENDER_CAPTIONS_MISSING: zero Dialogue events generated");
  }

  return [...header, ...events, ""].join("\n");
}
