"use client";

import React, { memo, useEffect, useRef } from "react";
import type { ExpressionConfig } from "./OverseerStateMachine";
import type { AudioVisemeSample } from "./useAudioVisemeEngine";

interface BrowSystemProps {
  expression: ExpressionConfig;
  sampleRef?: React.RefObject<AudioVisemeSample>;
}

export const OverseerBrowSystem: React.FC<BrowSystemProps> = memo(({ expression, sampleRef }) => {
  const { browTilt, primaryColor } = expression;
  const groupRef = useRef<SVGGElement | null>(null);
  const sampleRefRef = useRef(sampleRef);
  sampleRefRef.current = sampleRef;

  useEffect(() => {
    let raf = 0;
    let lift = 0;
    const loop = () => {
      const energy = sampleRefRef.current?.current?.energy ?? 0;
      const targetLift = -energy * 3.4;
      lift += (targetLift - lift) * 0.18;
      groupRef.current?.style.setProperty("--brow-lift", `${lift.toFixed(2)}px`);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <g ref={groupRef} className="overseer-brow-system">
      {/* Left Micro-Brow */}
      <g transform="translate(95, 42)">
        <g
          style={{
            transform: `translateY(var(--brow-lift, 0px)) rotate(${-browTilt}deg)`,
            transformOrigin: "0px 0px",
            transition: "transform 220ms cubic-bezier(0.23, 1, 0.32, 1)",
          }}
        >
          <line
            x1="-15"
            y1="0"
            x2="15"
            y2="0"
            stroke={primaryColor}
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeOpacity="0.45"
          />
        </g>
      </g>

      {/* Right Micro-Brow */}
      <g transform="translate(185, 42)">
        <g
          style={{
            transform: `translateY(var(--brow-lift, 0px)) rotate(${browTilt}deg)`,
            transformOrigin: "0px 0px",
            transition: "transform 220ms cubic-bezier(0.23, 1, 0.32, 1)",
          }}
        >
          <line
            x1="-15"
            y1="0"
            x2="15"
            y2="0"
            stroke={primaryColor}
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeOpacity="0.45"
          />
        </g>
      </g>
    </g>
  );
});

OverseerBrowSystem.displayName = "OverseerBrowSystem";
