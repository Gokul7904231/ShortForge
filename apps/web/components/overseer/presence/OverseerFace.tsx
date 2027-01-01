"use client";

import React, { memo, useState, useEffect, useRef, useCallback } from "react";
import type { FaceParameters, OverseerIntent, VoiceState, OverseerSentiment } from "@/factoryos/core/overseer/presence";
import {
  deriveOverseerExpression,
  EXPRESSION_MAP,
  type ExpressionConfig,
  type OverseerExpression,
} from "./OverseerStateMachine";
import { OverseerAmbientField } from "./OverseerAmbientField";
import { OverseerStatusRing } from "./OverseerStatusRing";
import { OverseerEyeSystem } from "./OverseerEyeSystem";
import { OverseerBrowSystem } from "./OverseerBrowSystem";
import { OverseerMouthSystem } from "./OverseerMouthSystem";
import type { AudioVisemeSample } from "./useAudioVisemeEngine";

export interface OverseerFaceProps {
  targetFaceParameters?: FaceParameters;
  intent?: OverseerIntent;
  voiceState?: VoiceState;
  sentiment?: OverseerSentiment;
  sampleRef?: React.RefObject<AudioVisemeSample>;
  activeJobsCount?: number;
  hasErrors?: boolean;
  width?: number;
  height?: number;
  className?: string;
  onFaceClick?: () => void;
  enableMouseLook?: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function applySentiment(base: ExpressionConfig, sentiment: OverseerSentiment, isSpeaking: boolean): ExpressionConfig {
  const next: ExpressionConfig = { ...base };
  switch (sentiment) {
    case "happy":
      next.eyeSquint = Math.max(-0.1, next.eyeSquint - 0.03);
      next.browTilt = clamp(next.browTilt + 3, -10, 10);
      next.pupilScale *= 1.06;
      if (!isSpeaking) next.mouthState = "smile";
      break;
    case "empathetic":
      next.eyeSquint = clamp(next.eyeSquint + 0.05, -0.15, 0.45);
      next.browTilt = next.browTilt + 1;
      next.pupilScale *= 1.03;
      if (!isSpeaking && next.mouthState === "concerned") next.mouthState = "neutral";
      break;
    case "focused":
      next.eyeSquint = clamp(next.eyeSquint + 0.07, -0.15, 0.45);
      next.browTilt = clamp(next.browTilt - 2, -10, 10);
      next.pupilScale *= 0.98;
      if (!isSpeaking) next.mouthState = "neutral";
      break;
    case "alert":
      next.eyeSquint = clamp(next.eyeSquint - 0.08, -0.15, 0.45);
      next.browTilt = clamp(next.browTilt + 4, -10, 10);
      next.pupilScale *= 1.12;
      next.ringSpeed = Math.max(1.4, next.ringSpeed * 0.55);
      break;
    case "neutral":
    default:
      break;
  }
  return next;
}

export const OverseerFace: React.FC<OverseerFaceProps> = memo(({
  targetFaceParameters,
  intent = "OBSERVING",
  voiceState = "IDLE",
  sentiment = "neutral",
  sampleRef,
  activeJobsCount = 0,
  hasErrors = false,
  width = 440,
  height = 267,
  className = "",
  onFaceClick,
  enableMouseLook = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<SVGGElement | null>(null);
  const [gaze, setGaze] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isHovered, setIsHovered] = useState(false);

  // Derive unified state from incoming intent, voice, and telemetry
  const expressionKey: OverseerExpression = deriveOverseerExpression(
    intent,
    voiceState,
    activeJobsCount,
    hasErrors
  );
  const isSpeaking = voiceState === "SPEAKING" || expressionKey === "speaking";

  // Apply targetFaceParameters (eye openness/scale/pupil/brow/gaze, mouth curve, tilt, scale, glow, pulse)
  let expression: ExpressionConfig = {
    ...(EXPRESSION_MAP[expressionKey] || EXPRESSION_MAP.observing),
  };
  expression = applySentiment(expression, sentiment, isSpeaking);

  const params = targetFaceParameters;
  const headTilt = clamp(params?.headTilt ?? 0, -15, 15);
  const faceScale = clamp(params?.faceScale ?? 1, 0.9, 1.1);
  const glowFactor = params ? 0.72 + clamp(params.glowIntensity, 0, 1) * 0.58 : 1;
  const effectiveMouthCurve = clamp(
    (params?.mouthCurve ?? 0) + (params?.mouthOpenness ?? 0) * 0.2,
    -1.2,
    1.2
  );

  if (params) {
    const eye = params.eye;
    const eyeOpenness = clamp(eye.openness, 0, 1);
    const sizeScale = ((eye.width || 1) + (eye.height || 1)) / 2;
    const pulseScale = clamp((params.pulseFrequency || 0.5) / 0.5, 0.5, 3);
    expression = {
      ...expression,
      eyeSquint: clamp(expression.eyeSquint + (0.88 - eyeOpenness), -0.15, 0.45),
      eyeScale: clamp(expression.eyeScale * sizeScale, 0.85, 1.2),
      pupilScale: clamp(expression.pupilScale * (eye.pupilScale || 1), 0.5, 1.5),
      browTilt: clamp(expression.browTilt + (eye.eyebrowAngle || 0) * 0.6, -12, 12),
      ringSpeed: Math.max(1.2, expression.ringSpeed / pulseScale),
      label: expression.label,
    };
  }

  // Contextual default gaze (looking down towards input when listening) + parameter gaze bias
  const paramGazeX = params?.eye.gazeX ?? 0;
  const paramGazeY = params?.eye.gazeY ?? 0;
  const defaultGaze =
    expressionKey === "listening"
      ? { x: clamp(paramGazeX, -1, 1), y: clamp(0.3 + paramGazeY, -1, 1) }
      : { x: clamp(paramGazeX, -1, 1), y: clamp(paramGazeY, -1, 1) };

  // Mouse / Pointer Gaze Tracking with boundary clamping (throttled to ~20fps)
  const lastGazeAtRef = useRef(0);
  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!enableMouseLook || !containerRef.current) return;
    const now = performance.now();
    if (now - lastGazeAtRef.current < 50) return;
    lastGazeAtRef.current = now;

    const rect = containerRef.current.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const deltaX = (e.clientX - centerX) / (window.innerWidth / 2);
    const deltaY = (e.clientY - centerY) / (window.innerHeight / 2);
    const nextX = Math.max(-1, Math.min(1, deltaX));
    const nextY = Math.max(-1, Math.min(1, deltaY));

    setGaze((prev) =>
      Math.abs(prev.x - nextX) < 0.02 && Math.abs(prev.y - nextY) < 0.02
        ? prev
        : { x: nextX, y: nextY }
    );
  }, [enableMouseLook]);

  useEffect(() => {
    if (!enableMouseLook) return;
    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, [enableMouseLook, handleMouseMove]);

  const mouseGazeActive = isHovered || (gaze.x !== 0 && gaze.y !== 0);
  const activeGaze = mouseGazeActive
    ? {
        x: Math.max(-1, Math.min(1, gaze.x + paramGazeX * 0.35)),
        y: Math.max(-1, Math.min(1, gaze.y + paramGazeY * 0.35)),
      }
    : defaultGaze;

  const headTransform = `translate(140 85) rotate(${headTilt.toFixed(2)}) scale(${faceScale.toFixed(3)}) translate(-140 -85)`;
  const isInteractive = typeof onFaceClick === "function";

  // Whole-face talking physics: 1-3px lift + 1-2deg syllable tilt, 60fps isolated from React.
  const headStateRef = useRef({ isSpeaking, headTilt, faceScale, sampleRef });
  headStateRef.current = { isSpeaking, headTilt, faceScale, sampleRef };

  useEffect(() => {
    let raf = 0;
    let lift = 0;
    let tilt = 0;
    const loop = (now: number) => {
      const {
        isSpeaking: speaking,
        headTilt: baseTilt,
        faceScale: scale,
        sampleRef: sample,
      } = headStateRef.current;
      const s = speaking ? sample?.current : undefined;
      const energy = s?.energy ?? 0;
      const open = s?.mouthOpen ?? 0;
      const stress = clamp(energy * 0.7 + open * 0.35, 0, 1);
      const targetLift = speaking
        ? -(1.1 + stress * 1.9 + Math.sin(now / 140) * stress * 0.3)
        : 0;
      lift += (targetLift - lift) * (targetLift < lift ? 0.2 : 0.1);
      const targetTilt = speaking ? Math.sin(now / 260) * (0.4 + stress * 1.6) : 0;
      tilt += (targetTilt - tilt) * 0.12;

      const node = headRef.current;
      if (node) {
        node.setAttribute(
          "transform",
          `translate(140 ${(85 + lift).toFixed(2)}) rotate(${(baseTilt + tilt).toFixed(2)}) scale(${scale.toFixed(3)}) translate(-140 -85)`
        );
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div
      ref={containerRef}
      className={`relative inline-flex items-center justify-center select-none transition-transform duration-200 ${isInteractive ? "cursor-pointer hover:scale-[1.02] active:scale-[0.98]" : "cursor-default"} ${className}`}
      style={{ width: "100%", maxWidth: width, height: "auto", aspectRatio: "280 / 170" }}
      onClick={isInteractive ? onFaceClick : undefined}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => {
        setIsHovered(false);
        setGaze({ x: 0, y: 0 });
      }}
      role="img"
      aria-label={`Overseer Status: ${expression.label}`}
    >
      <svg
        viewBox="0 0 280 170"
        className="w-full h-full overflow-visible"
        xmlns="http://www.w3.org/2000/svg"
      >
        <g ref={headRef} transform={headTransform}>
          {/* Layer 1: Ambient Energy Field & Visor Shell */}
          <OverseerAmbientField expression={expression} glowFactor={glowFactor} />

          {/* Layer 2: Dynamic Segmented Status Ring */}
          <OverseerStatusRing expression={expression} />

          {/* Layer 3: Micro-Brow Expressive System */}
          <OverseerBrowSystem expression={expression} sampleRef={sampleRef} />

          {/* Layer 4: Layered Gaze-Tracking SVG Eyes */}
          <OverseerEyeSystem
            expression={expression}
            targetGaze={activeGaze}
            isMouseGazeActive={mouseGazeActive}
            isSpeaking={isSpeaking}
            sampleRef={sampleRef}
          />

          {/* Layer 5: 60fps Vector Morphing Viseme Mouth System */}
          <OverseerMouthSystem
            expression={expression}
            isSpeaking={isSpeaking}
            mouthCurve={effectiveMouthCurve}
            sampleRef={sampleRef}
          />
        </g>
      </svg>
    </div>
  );
});

OverseerFace.displayName = "OverseerFace";
