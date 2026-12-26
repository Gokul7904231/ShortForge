/**
 * F07VisualContactSheetJudge — Single-call 3x2 contact-sheet visual defect check.
 *
 * Truthfulness invariant (CLAIM <= EVIDENCE):
 * When GEMINI_API_KEY / GOOGLE_API_KEY is absent, explicitly returns
 * `visualJudgeStatus: "SKIPPED_UNCONFIGURED"` rather than a fabricated PASS.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type VisualJudgeStatus = "PASS" | "FAIL" | "SKIPPED_UNCONFIGURED" | "ERROR";

export interface F07VisualJudgeResult {
  visualJudgeStatus: VisualJudgeStatus;
  score: number | null;
  textLegible: boolean | null;
  noBlankOrCorruptFrames: boolean | null;
  topicRelevantVisuals: boolean | null;
  cleanCaptionZone: boolean | null;
  defects: string[];
}

export async function runF07VisualContactSheetJudge(params: {
  videoPath: string;
  durationSeconds: number;
  topic: string;
  isQuiz?: boolean;
}): Promise<F07VisualJudgeResult> {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
  if (!apiKey) {
    return {
      visualJudgeStatus: "SKIPPED_UNCONFIGURED",
      score: null,
      textLegible: null,
      noBlankOrCorruptFrames: null,
      topicRelevantVisuals: null,
      cleanCaptionZone: null,
      defects: ["VLM_KEY_UNCONFIGURED"],
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-f07-judge-"));
  const sheetPath = path.join(tmpDir, "contact.jpg");
  try {
    const dur = Math.max(1, params.durationSeconds);
    const fps = Math.max(0.1, 6 / dur);
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-i",
        params.videoPath,
        "-vf",
        `fps=${fps.toFixed(4)},scale=360:-1,tile=3x2`,
        "-frames:v",
        "1",
        "-q:v",
        "4",
        sheetPath,
      ],
      { timeout: 15_000 },
    );

    if (!fs.existsSync(sheetPath) || fs.statSync(sheetPath).size === 0) {
      return {
        visualJudgeStatus: "ERROR",
        score: null,
        textLegible: null,
        noBlankOrCorruptFrames: null,
        topicRelevantVisuals: null,
        cleanCaptionZone: null,
        defects: ["CONTACT_SHEET_EMPTY"],
      };
    }

    const imageBase64 = fs.readFileSync(sheetPath).toString("base64");
    const prompt = [
      `Inspect this 3x2 contact sheet from a vertical Short about "${params.topic}".`,
      params.isQuiz
        ? "This is a Quiz video; ensure no stray narration captions collide with option tiles."
        : "",
      "Respond strictly with JSON:",
      '{"textLegible":boolean,"noBlankOrCorruptFrames":boolean,"topicRelevantVisuals":boolean,"cleanCaptionZone":boolean,"score":0-100,"defects":string[]}',
    ]
      .filter(Boolean)
      .join(" ");

    const model = (process.env.VISUAL_SAFETY_GEMINI_MODEL || "gemini-2.5-flash").trim();
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inlineData: { mimeType: "image/jpeg", data: imageBase64 } },
              ],
            },
          ],
          generationConfig: { responseMimeType: "application/json" },
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (!res.ok) {
      console.error(
        `[F07VisualContactSheetJudge] Gemini vision request failed: model=${model} status=${res.status}`,
      );
      return {
        visualJudgeStatus: "ERROR",
        score: null,
        textLegible: null,
        noBlankOrCorruptFrames: null,
        topicRelevantVisuals: null,
        cleanCaptionZone: null,
        defects: [`VLM_HTTP_${res.status}`],
      };
    }

    const body = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = body.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
    const parsed = JSON.parse(raw) as Partial<F07VisualJudgeResult>;
    const textLegible = Boolean(parsed.textLegible);
    const noBlank = Boolean(parsed.noBlankOrCorruptFrames);
    const relevant = Boolean(parsed.topicRelevantVisuals);
    const cleanZone = Boolean(parsed.cleanCaptionZone);
    const score = typeof parsed.score === "number" ? parsed.score : 0;
    const defects = Array.isArray(parsed.defects) ? parsed.defects.map(String) : [];

    const passed = textLegible && noBlank && score >= 60;
    return {
      visualJudgeStatus: passed ? "PASS" : "FAIL",
      score,
      textLegible,
      noBlankOrCorruptFrames: noBlank,
      topicRelevantVisuals: relevant,
      cleanCaptionZone: cleanZone,
      defects,
    };
  } catch (err) {
    return {
      visualJudgeStatus: "ERROR",
      score: null,
      textLegible: null,
      noBlankOrCorruptFrames: null,
      topicRelevantVisuals: null,
      cleanCaptionZone: null,
      defects: [err instanceof Error ? err.message : String(err)],
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
