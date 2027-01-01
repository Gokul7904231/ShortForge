"use client";

import React, { memo } from "react";
import type { ExpressionConfig } from "./OverseerStateMachine";

interface StatusRingProps {
  expression: ExpressionConfig;
}

export const OverseerStatusRing: React.FC<StatusRingProps> = memo(({ expression }) => {
  const { primaryColor, secondaryColor, ringMode, ringSpeed } = expression;
  const isRotating = ringMode === "spinning" || ringMode === "rendering" || ringMode === "listening";
  const isPulsing = ringMode === "pulse" || ringMode === "alert" || ringMode === "success";
  const rotationDuration = Math.max(1.5, ringSpeed);
  const pulseDuration = Math.max(0.8, ringSpeed * 0.28);

  return (
    <g className="overseer-status-ring">
      <defs>
        <linearGradient id="ring-glow-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={primaryColor} stopOpacity="0.85" />
          <stop offset="50%" stopColor={secondaryColor} stopOpacity="0.3" />
          <stop offset="100%" stopColor={primaryColor} stopOpacity="0.05" />
        </linearGradient>

        <filter id="ring-soft-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="1.2" />
        </filter>
      </defs>

      {/* Outer Fine Dash Circle */}
      <circle
        cx="140"
        cy="85"
        r="80"
        fill="none"
        stroke={primaryColor}
        strokeWidth="0.75"
        strokeDasharray="2 10"
        strokeOpacity="0.2"
      >
        {isRotating && (
          <animateTransform
            attributeName="transform"
            type="rotate"
            from="0 140 85"
            to="360 140 85"
            dur={`${rotationDuration}s`}
            repeatCount="indefinite"
          />
        )}
      </circle>

      {/* Inner Targeting Reticle Arc (pulses softly while speaking/alerting) */}
      <circle
        cx="140"
        cy="85"
        r="71"
        fill="none"
        stroke={primaryColor}
        strokeWidth={isPulsing ? 1 : 0.6}
        strokeDasharray="5 16"
        strokeOpacity={isPulsing ? 0.28 : 0.12}
        filter={isPulsing ? "url(#ring-soft-glow)" : undefined}
      >
        {isRotating && (
          <animateTransform
            attributeName="transform"
            type="rotate"
            from="360 140 85"
            to="0 140 85"
            dur={`${Math.max(2, rotationDuration * 2.4)}s`}
            repeatCount="indefinite"
          />
        )}
        {isPulsing && (
          <>
            <animate
              attributeName="stroke-opacity"
              values="0.16;0.55;0.16"
              dur={`${pulseDuration}s`}
              repeatCount="indefinite"
            />
            <animate
              attributeName="stroke-width"
              values="0.7;1.4;0.7"
              dur={`${pulseDuration}s`}
              repeatCount="indefinite"
            />
          </>
        )}
      </circle>

      {/* 4 Cardinal Telemetry Ticks */}
      <g stroke={primaryColor} strokeWidth="1.5" strokeOpacity="0.4">
        {/* Top Tick */}
        <line x1="140" y1="6" x2="140" y2="11" />
        {/* Bottom Tick */}
        <line x1="140" y1="159" x2="140" y2="164" />
        {/* Left Tick */}
        <line x1="61" y1="85" x2="66" y2="85" />
        {/* Right Tick */}
        <line x1="214" y1="85" x2="219" y2="85" />
      </g>
    </g>
  );
});

OverseerStatusRing.displayName = "OverseerStatusRing";
