import type { Viseme } from "./useAudioVisemeEngine";

export interface RhubarbCue {
  start: number;
  end: number;
  value: string;
}

export interface RhubarbCueSheet {
  mouthCues: RhubarbCue[];
}

export function mapOculusViseme(oculus: string | undefined | null): Viseme {
  switch (oculus) {
    case "viseme_PP":
      return "MM";
    case "viseme_FF":
    case "viseme_TH":
      return "FV";
    case "viseme_aa":
      return "AA";
    case "viseme_O":
    case "viseme_U":
      return "OH";
    case "viseme_E":
    case "viseme_I":
    case "viseme_SS":
    case "viseme_CH":
    case "viseme_DD":
    case "viseme_kk":
    case "viseme_nn":
    case "viseme_RR":
      return "EE";
    case "viseme_sil":
    default:
      return "REST";
  }
}

export function mapRhubarbCue(value: string | undefined | null): Viseme {
  switch (value) {
    case "A":
      return "MM";
    case "B":
    case "C":
      return "EE";
    case "D":
      return "AA";
    case "E":
    case "F":
      return "OH";
    case "G":
      return "FV";
    case "H":
      return "AA";
    case "X":
    default:
      return "REST";
  }
}

export function lookupRhubarbViseme(sheet: RhubarbCueSheet, currentTimeSec: number): Viseme {
  const cues = sheet.mouthCues;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (currentTimeSec >= cue.start && currentTimeSec < cue.end) {
      return mapRhubarbCue(cue.value);
    }
  }
  return "REST";
}

export async function fetchRhubarbCueSheet(jsonUrl: string): Promise<RhubarbCueSheet | null> {
  try {
    const res = await fetch(jsonUrl);
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<RhubarbCueSheet>;
    if (!Array.isArray(data.mouthCues)) return null;
    return { mouthCues: data.mouthCues };
  } catch {
    return null;
  }
}
