"use client";

import React, { memo, useEffect, useRef } from "react";
import type { ExpressionConfig } from "./OverseerStateMachine";
import type { AudioVisemeSample, Viseme } from "./useAudioVisemeEngine";

interface MouthSystemProps {
  expression: ExpressionConfig;
  isSpeaking?: boolean;
  mouthCurve?: number;
  sampleRef?: React.RefObject<AudioVisemeSample>;
}

interface MouthShape {
  halfWidth: number;
  upper: number;
  lower: number;
  curve: number;
  roundness: number;
  tuck: number;
  cavity: number;
}

const MOUTH_STATE_CURVE: Record<ExpressionConfig["mouthState"], number> = {
  smile: 0.9,
  success: 0.9,
  concerned: -0.9,
  thinking: -0.15,
  speaking: 0.05,
  neutral: 0,
};

const MOUTH_CENTER_X = 140;
const MOUTH_CENTER_Y = 130;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function buildMouthPath(shape: MouthShape): string {
  const cx = MOUTH_CENTER_X;
  const cy = MOUTH_CENTER_Y;
  const w = Math.max(0.6, shape.halfWidth);
  const u = Math.max(0.2, shape.upper);
  const l = Math.max(0.2, shape.lower);
  const cornerY = cy - shape.curve * 1.6;
  const topY = cy - u;
  const bottomY = cy + l;
  const round = clamp(shape.roundness, 0, 1);
  // Control x-span: 1 = true ellipse, lower = flatter rounded capsule.
  const kx = 0.6 + 0.4 * round;
  const topCtrlY = cornerY + (topY - cornerY) * 1.333 + shape.tuck * Math.min(4.2, u * 0.9 + 1.6);
  const botCtrlY = cornerY + (bottomY - cornerY) * 1.333;
  const left = (cx - w).toFixed(2);
  const right = (cx + w).toFixed(2);
  const c1x = (cx - w * kx).toFixed(2);
  const c2x = (cx + w * kx).toFixed(2);
  return [
    `M ${left} ${cornerY.toFixed(2)}`,
    `C ${c1x} ${topCtrlY.toFixed(2)} ${c2x} ${topCtrlY.toFixed(2)} ${right} ${cornerY.toFixed(2)}`,
    `C ${c2x} ${botCtrlY.toFixed(2)} ${c1x} ${botCtrlY.toFixed(2)} ${left} ${cornerY.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function buildCavityPath(shape: MouthShape): string {
  return buildMouthPath({
    halfWidth: shape.halfWidth * 0.72,
    upper: Math.max(0.1, shape.upper * 0.6),
    lower: Math.max(0.1, shape.lower * 0.64),
    curve: shape.curve,
    roundness: shape.roundness,
    tuck: shape.tuck * 0.35,
    cavity: 0,
  });
}

function visemeTarget(viseme: Viseme, open: number, width: number, energy: number): MouthShape {
  const punch = 1 + energy * 0.12;
  switch (viseme) {
    case "AA":
      return {
        halfWidth: 9.8 + width * 3.2,
        upper: (2.3 + open * 10) * punch,
        lower: (2.8 + open * 13) * punch,
        curve: 0.06,
        roundness: 0.9,
        tuck: 0,
        cavity: 0.18 * open,
      };
    case "OH":
      return {
        halfWidth: 6.8 + width * 1.6 + open * 1.0,
        upper: (2.4 + open * 8.2) * punch,
        lower: (2.8 + open * 10.2) * punch,
        curve: -0.04,
        roundness: 1,
        tuck: 0,
        cavity: 0.95 * open,
      };
    case "EE":
      return {
        halfWidth: 13.5 + width * 4.5,
        upper: (1.4 + open * 4.0) * punch,
        lower: (1.6 + open * 5.6) * punch,
        curve: 0.28,
        roundness: 0.58,
        tuck: 0,
        cavity: 0.12 * open,
      };
    case "FV":
      return {
        halfWidth: 9.5 + width * 3,
        upper: (1.8 + open * 2.8) * punch,
        lower: (1.3 + open * 2.4) * punch,
        curve: 0.03,
        roundness: 0.7,
        tuck: 1,
        cavity: 0.05 * open,
      };
    case "MM":
      return {
        halfWidth: 7.8 + width * 1.8,
        upper: 1.05,
        lower: 1.05,
        curve: 0.04,
        roundness: 1,
        tuck: 0,
        cavity: 0,
      };
    case "REST":
    default:
      return {
        halfWidth: 9.2 + width * 1.2,
        upper: 0.55,
        lower: 0.85,
        curve: 0.05,
        roundness: 1,
        tuck: 0,
        cavity: 0,
      };
  }
}

function idleShape(expression: ExpressionConfig, mouthCurve: number): MouthShape {
  const base = MOUTH_STATE_CURVE[expression.mouthState] ?? 0;
  return {
    halfWidth: 8.6,
    upper: 0.52,
    lower: 0.78,
    curve: clamp(base + mouthCurve * 0.6, -1.2, 1.2),
    roundness: 1,
    tuck: 0,
    cavity: 0,
  };
}

export const OverseerMouthSystem: React.FC<MouthSystemProps> = memo(({
  expression,
  isSpeaking = false,
  mouthCurve = 0,
  sampleRef,
}) => {
  const glowPathRef = useRef<SVGPathElement | null>(null);
  const corePathRef = useRef<SVGPathElement | null>(null);
  const cavityPathRef = useRef<SVGPathElement | null>(null);
  const highlightRef = useRef<SVGEllipseElement | null>(null);
  const stateRef = useRef({ expression, isSpeaking, mouthCurve, sampleRef });
  stateRef.current = { expression, isSpeaking, mouthCurve, sampleRef };

  const initialShape = idleShape(expression, mouthCurve);
  const initialPath = buildMouthPath(initialShape);
  const initialCavityPath = buildCavityPath(initialShape);

  useEffect(() => {
    let raf = 0;
    const current: MouthShape = { ...idleShape(stateRef.current.expression, stateRef.current.mouthCurve) };
    let open = 0;
    let energy = 0;
    let targetCavity = 0;

    const loop = () => {
      const { expression: expr, isSpeaking: speaking, mouthCurve: curveParam, sampleRef: sample } = stateRef.current;
      const s = sample?.current;

      let targetOpen = 0;
      let targetEnergy = 0;
      let targetWidth = 0.5;
      let targetViseme: Viseme = "REST";

      if (speaking && s) {
        targetOpen = s.mouthOpen;
        targetEnergy = s.energy;
        targetWidth = s.mouthWidth;
        targetViseme = s.viseme;
      }

      // Snappy attack so syllables pop, softer release so it never strobes.
      open += (targetOpen - open) * (targetOpen > open ? 0.58 : 0.24);
      energy += (targetEnergy - energy) * (targetEnergy > energy ? 0.5 : 0.14);
      const width = 0.5 + (targetWidth - 0.5) * 0.3;

      let target: MouthShape;
      if (speaking) {
        const t = visemeTarget(targetViseme, open, width, energy);
        const baseCurve = MOUTH_STATE_CURVE[expr.mouthState] ?? 0;
        const curveMix = clamp(baseCurve * 0.25 + curveParam * 0.6, -1.2, 1.2);
        target = { ...t, curve: clamp(t.curve + curveMix * 0.55, -1.2, 1.2) };
      } else {
        target = idleShape(expr, curveParam);
      }

      const isOpening = target.cavity >= current.cavity;
      const attack = isOpening ? 0.56 : 0.28;
      const release = 0.24;
      const widthRate = target.halfWidth > current.halfWidth ? attack : release;
      current.halfWidth += (target.halfWidth - current.halfWidth) * widthRate;
      current.upper += (target.upper - current.upper) * (target.upper > current.upper ? attack : release);
      current.lower += (target.lower - current.lower) * (target.lower > current.lower ? attack : release);
      current.curve += (target.curve - current.curve) * 0.2;
      current.roundness += (target.roundness - current.roundness) * 0.26;
      current.tuck += (target.tuck - current.tuck) * (target.tuck > current.tuck ? 0.38 : 0.22);
      current.cavity += (target.cavity - current.cavity) * (target.cavity > current.cavity ? 0.42 : 0.26);
      targetCavity = clamp(current.cavity, 0, 1);

      const d = buildMouthPath(current);
      const glow = glowPathRef.current;
      const core = corePathRef.current;
      const cavity = cavityPathRef.current;
      const hl = highlightRef.current;

      if (glow) {
        glow.setAttribute("d", d);
        glow.setAttribute("opacity", (0.42 + energy * 0.4 + (speaking ? 0.08 : 0)).toFixed(3));
        glow.setAttribute("stroke-width", (2 + energy * 2.4).toFixed(2));
      }
      if (core) {
        core.setAttribute("d", d);
        core.setAttribute("stroke-width", (1.0 + energy * 0.35).toFixed(2));
      }
      if (cavity) {
        cavity.setAttribute("d", buildCavityPath(current));
        cavity.setAttribute("opacity", (targetCavity * 0.92).toFixed(3));
        cavity.setAttribute("stroke-opacity", (targetCavity * 0.55).toFixed(3));
      }
      if (hl) {
        const topY = MOUTH_CENTER_Y - current.upper;
        hl.setAttribute("cx", (MOUTH_CENTER_X - current.halfWidth * 0.3).toFixed(2));
        hl.setAttribute("cy", (topY + Math.max(0.25, current.upper * 0.34)).toFixed(2));
        hl.setAttribute("rx", clamp(current.halfWidth * 0.22, 0.8, 2.8).toFixed(2));
        hl.setAttribute("ry", clamp(current.upper * 0.26, 0.24, 2.1).toFixed(2));
        const sizeBoost = clamp((current.upper + current.lower) / 7, 0.35, 1);
        hl.setAttribute("opacity", (0.42 + sizeBoost * 0.45 + energy * 0.08).toFixed(3));
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const { primaryColor, secondaryColor } = expression;

  return (
    <g className="overseer-mouth-system">
      <defs>
        <linearGradient id="overseer-mouth-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#E0F2FE" />
          <stop offset="32%" stopColor="#7DD3FC" />
          <stop offset="68%" stopColor={secondaryColor} />
          <stop offset="100%" stopColor={primaryColor} />
        </linearGradient>
        <linearGradient id="overseer-mouth-cavity-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#030B16" />
          <stop offset="100%" stopColor="#0B1E3A" />
        </linearGradient>
      </defs>

      {/* Bold outer neon-blue bloom */}
      <path
        ref={glowPathRef}
        d={initialPath}
        fill={primaryColor}
        fillOpacity="0.42"
        stroke={secondaryColor}
        strokeWidth="2.2"
        strokeLinejoin="round"
        style={{ filter: "blur(3.2px)", transition: "fill 300ms ease, stroke 300ms ease" }}
      />

      {/* Filled neon viseme shape */}
      <path
        ref={corePathRef}
        d={initialPath}
        fill="url(#overseer-mouth-fill)"
        stroke="#BFE6FF"
        strokeWidth="1"
        strokeOpacity="0.9"
        strokeLinejoin="round"
        style={{ transition: "stroke 300ms ease" }}
      />

      {/* Hollow inner mouth cavity for open vowels (AA / OH / EE / FV) */}
      <path
        ref={cavityPathRef}
        d={initialCavityPath}
        fill="url(#overseer-mouth-cavity-fill)"
        stroke="#BAE6FD"
        strokeWidth="0.75"
        strokeLinejoin="round"
        opacity="0"
      />

      {/* Crisp inner specular highlight */}
      <ellipse
        ref={highlightRef}
        cx="137.5"
        cy="128.8"
        rx="1.9"
        ry="0.3"
        fill="#FFFFFF"
        opacity="0.55"
      />
    </g>
  );
});

OverseerMouthSystem.displayName = "OverseerMouthSystem";
