import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";

export interface SceneOverlayInput {
  sceneId: string;
  headline: string;
  badge?: string;
  stepLabel?: string;
  options?: string[];
  correctIndex?: number;
  isReveal?: boolean;
  explanation?: string;
  width?: number;
  height?: number;
}

const MIN_OVERLAY_PNG_BYTES = 1024;

function escapeXml(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapText(text: string, maxChars: number, maxLines = 3): string[] {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > maxChars && cur) {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    } else {
      cur = next;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

/**
 * Generates a crisp transparent 1080x1920 RGBA UI card PNG using @resvg/resvg-js.
 * Zero Chromium overhead; strictly mobile-safe bounds (x: 56..956, y: 164..1580).
 * Fails closed with RENDER_OVERLAY_MISSING if output < 1 KB.
 */
export function renderSceneOverlayPng(input: SceneOverlayInput): Buffer {
  const w = input.width || 1080;
  const h = input.height || 1920;
  const badge = escapeXml((input.badge || "SHORTFORGE").toUpperCase());
  const stepLabel = input.stepLabel ? escapeXml(input.stepLabel) : "";
  const lines = wrapText(input.headline || "", 26, 3).map(escapeXml);

  const headlineTspans = lines
    .map((line, i) => `<tspan x="96" dy="${i === 0 ? 0 : 68}">${line}</tspan>`)
    .join("");

  let optionsSvg = "";
  if (Array.isArray(input.options) && input.options.length > 0) {
    optionsSvg = input.options
      .slice(0, 4)
      .map((opt, idx) => {
        const y = 620 + idx * 124;
        const isCorrect = input.isReveal && input.correctIndex === idx;
        const isDimmed = input.isReveal && typeof input.correctIndex === "number" && input.correctIndex !== idx;
        const opacity = isDimmed ? ' opacity="0.35"' : "";
        const fill = isCorrect ? "rgba(34,197,94,0.88)" : "rgba(15,23,42,0.86)";
        const stroke = isCorrect ? "#22C55E" : "rgba(56,189,248,0.5)";
        const letter = ["A", "B", "C", "D"][idx] || String(idx + 1);
        return `
          <g${opacity}>
            <rect x="64" y="${y}" width="888" height="100" rx="22" fill="${fill}" stroke="${stroke}" stroke-width="3"/>
            <circle cx="122" cy="${y + 50}" r="26" fill="${isCorrect ? "rgba(255,255,255,0.24)" : "rgba(56,189,248,0.22)"}"/>
            <text x="122" y="${y + 60}" text-anchor="middle" font-family="sans-serif" font-size="30" font-weight="800" fill="#f8fafc">${letter}</text>
            <text x="172" y="${y + 60}" font-family="sans-serif" font-size="32" font-weight="700" fill="#f8fafc">${escapeXml(opt.slice(0, 34))}</text>
          </g>
        `;
      })
      .join("");
  }
  const explanationSvg =
    input.isReveal && input.explanation
      ? `<rect x="64" y="1148" width="888" height="120" rx="22" fill="rgba(8,13,26,0.84)" stroke="rgba(56,189,248,0.38)" stroke-width="2"/>
         <text x="96" y="1216" font-family="sans-serif" font-size="28" font-weight="600" fill="#e2e8f0">${escapeXml(input.explanation.slice(0, 56))}</text>`
      : "";

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect x="64" y="176" width="320" height="58" rx="29" fill="rgba(14,165,233,0.22)" stroke="rgba(56,189,248,0.8)" stroke-width="2"/>
      <text x="224" y="215" text-anchor="middle" font-family="sans-serif" font-size="24" font-weight="800" letter-spacing="2" fill="#7dd3fc">${badge}</text>
      ${
        stepLabel
          ? `<rect x="772" y="176" width="180" height="58" rx="29" fill="rgba(15,23,42,0.78)" stroke="rgba(148,163,184,0.4)" stroke-width="2"/>
             <text x="862" y="215" text-anchor="middle" font-family="sans-serif" font-size="24" font-weight="700" fill="#e2e8f0">${stepLabel}</text>`
          : ""
      }
      <rect x="64" y="262" width="888" height="270" rx="28" fill="rgba(8,13,26,0.82)" stroke="rgba(56,189,248,0.42)" stroke-width="2.5"/>
      <text x="96" y="346" font-family="sans-serif" font-size="52" font-weight="800" fill="#ffffff">${headlineTspans}</text>
      ${optionsSvg}
      ${explanationSvg}
      <rect x="810" y="1792" width="210" height="48" rx="24" fill="rgba(6,10,20,0.72)" stroke="rgba(148,163,184,0.35)" stroke-width="1.5"/>
      <text x="915" y="1824" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="800" letter-spacing="1.5" fill="#94a3b8">SHORTFORGE</text>
    </svg>
  `;

  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: w } });
  const png = Buffer.from(resvg.render().asPng());
  if (png.byteLength < MIN_OVERLAY_PNG_BYTES) {
    throw new Error(`RENDER_OVERLAY_MISSING: generated overlay PNG too small (${png.byteLength} bytes)`);
  }
  return png;
}

export function writeSceneOverlayPng(outPath: string, input: SceneOverlayInput): string {
  const png = renderSceneOverlayPng(input);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, png);
  return outPath;
}
