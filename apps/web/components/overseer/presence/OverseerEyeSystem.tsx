"use client";

import React, { useEffect, useRef, memo } from "react";
import type { ExpressionConfig } from "./OverseerStateMachine";
import type { AudioVisemeSample } from "./useAudioVisemeEngine";

interface EyeSystemProps {
  expression: ExpressionConfig;
  targetGaze?: { x: number; y: number }; // -1 to 1 range
  isMouseGazeActive?: boolean;
  isSpeaking?: boolean;
  sampleRef?: React.RefObject<AudioVisemeSample>;
}

export const OverseerEyeSystem: React.FC<EyeSystemProps> = memo(({
  expression,
  targetGaze = { x: 0, y: 0 },
  isMouseGazeActive = true,
  isSpeaking = false,
  sampleRef,
}) => {
  const containerRef = useRef<SVGGElement | null>(null);
  const stateRef = useRef({ expression, targetGaze, isMouseGazeActive, isSpeaking, sampleRef });
  stateRef.current = { expression, targetGaze, isMouseGazeActive, isSpeaking, sampleRef };

  // Micro-motion, Blink, Saccade & Iris Ring State (isolated from React renders for 60 FPS)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let isMounted = true;
    let animFrame = 0;
    let lastTime = 0;

    let curX = 0;
    let curY = 0;
    let saccadeX = 0;
    let saccadeY = 0;
    let nextSaccadeTime = performance.now() + 1500 + Math.random() * 2000;

    let isBlinking = false;
    let blinkStartTime = 0;
    let blinkDuration = 180;
    let isDoubleBlink = false;
    let nextBlinkTime = performance.now() + 3000 + Math.random() * 2000;

    let irisRotation = 0;
    let irisPulse = 1;

    const loop = (now: number) => {
      if (!isMounted) return;
      const dt = lastTime ? Math.min(50, now - lastTime) : 16;
      lastTime = now;

      const { expression: expr, targetGaze: gaze, isMouseGazeActive: mouseActive, isSpeaking: speaking, sampleRef: sample } = stateRef.current;

      // 1. Subtle Saccade Trigger when not mouse-tracking
      if (now > nextSaccadeTime && !mouseActive) {
        saccadeX = (Math.random() - 0.5) * 2.6;
        saccadeY = (Math.random() - 0.5) * 1.4;
        nextSaccadeTime = now + 1400 + Math.random() * 2200;
      }

      // 2. Target Gaze Lerp + subtle pupil micro-tracking drift
      const microX = Math.sin(now / 1700) * 0.42 + Math.sin(now / 430) * 0.16;
      const microY = Math.cos(now / 2100) * 0.26 + Math.sin(now / 610) * 0.1;
      const targetX = gaze.x * 8 + saccadeX + microX;
      const targetY = gaze.y * 5 + saccadeY + microY;
      curX += (targetX - curX) * 0.14;
      curY += (targetY - curY) * 0.14;

      // 3. Autonomous Natural Blink every ~3-5s (scaleY)
      let blinkScaleL = 1;
      let blinkScaleR = 1;

      if (!isBlinking && now > nextBlinkTime) {
        isBlinking = true;
        blinkStartTime = now;
        blinkDuration = 150 + Math.random() * 50;
        isDoubleBlink = Math.random() < 0.18;
      }

      if (isBlinking) {
        const progress = (now - blinkStartTime) / blinkDuration;
        if (progress <= 0.5) {
          const closeP = progress / 0.5;
          blinkScaleL = 1 - closeP * 0.94;
          blinkScaleR = 1 - closeP * 0.94;
        } else if (progress <= 1.0) {
          const openP = (progress - 0.5) / 0.5;
          blinkScaleL = 0.06 + openP * 0.94;
          blinkScaleR = 0.06 + Math.min(1, openP * 1.04) * 0.94;
        } else {
          isBlinking = false;
          if (isDoubleBlink) {
            isDoubleBlink = false;
            nextBlinkTime = now + 80;
          } else {
            nextBlinkTime = now + 3000 + Math.random() * 2000;
          }
        }
      }

      // 4. Speech-coupled eye squint, cheek push, and glow intensity
      const energy = speaking ? sample?.current?.energy ?? 0 : 0;
      const mouthOpen = speaking ? sample?.current?.mouthOpen ?? 0 : 0;
      const speechStress = Math.max(0, Math.min(1, energy * 0.75 + mouthOpen * 0.35));
      const speechSquint = 1 - speechStress * 0.13;
      const cheekY = -speechStress * 1.5;
      const eyeGlow = 0.18 + speechStress * 0.36;

      // 5. Dashed Iris Ring: gentle rotation while thinking, soft pulse while speaking
      const ringMode = expr.ringMode;
      const ringSpeed = Math.max(1, expr.ringSpeed);
      const rotating = ringMode === "spinning" || ringMode === "rendering";
      if (rotating) {
        irisRotation = (irisRotation + (360 / (ringSpeed * 2.5)) * (dt / 1000)) % 360;
      }
      const pulseActive = speaking || ringMode === "pulse" || ringMode === "alert" || ringMode === "success";
      const targetPulse = pulseActive
        ? 1 + (0.03 + energy * 0.1) * (0.5 + 0.5 * Math.sin(now * 0.011))
        : 1;
      irisPulse += (targetPulse - irisPulse) * 0.2;

      // Apply CSS Variables directly to SVG group
      el.style.setProperty("--pupil-x", `${curX.toFixed(2)}px`);
      el.style.setProperty("--pupil-y", `${curY.toFixed(2)}px`);
      el.style.setProperty("--blink-l", (blinkScaleL * speechSquint).toFixed(3));
      el.style.setProperty("--blink-r", (blinkScaleR * speechSquint).toFixed(3));
      el.style.setProperty("--cheek-y", `${cheekY.toFixed(2)}px`);
      el.style.setProperty("--eye-glow", eyeGlow.toFixed(3));
      el.style.setProperty("--iris-rot", `${irisRotation.toFixed(2)}deg`);
      el.style.setProperty("--iris-pulse", irisPulse.toFixed(3));

      animFrame = requestAnimationFrame(loop);
    };

    animFrame = requestAnimationFrame(loop);

    return () => {
      isMounted = false;
      cancelAnimationFrame(animFrame);
    };
  }, []);

  const { primaryColor, secondaryColor, eyeSquint, eyeScale, pupilScale } = expression;

  return (
    <g ref={containerRef} className="overseer-eye-system">
      <defs>
        {/* Pure Electric Blue Luminous Radial Gradient (No Black Pupil) */}
        <radialGradient id="overseer-luminous-core-gradient" cx="45%" cy="38%" r="65%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
          <stop offset="25%" stopColor="#60A5FA" stopOpacity="0.95" />
          <stop offset="55%" stopColor={secondaryColor || "#3B82F6"} stopOpacity="0.92" />
          <stop offset="85%" stopColor={primaryColor || "#1D4ED8"} stopOpacity="0.90" />
          <stop offset="100%" stopColor="#0B1E48" stopOpacity="0.85" />
        </radialGradient>

        <radialGradient id="overseer-inner-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.8" />
          <stop offset="60%" stopColor="#3B82F6" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#1E40AF" stopOpacity="0" />
        </radialGradient>

        <filter id="eye-glow-filter" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>
      </defs>

      {/* LEFT EYE CONTAINER */}
      <g transform="translate(95, 82)">
        {/* Outer Dark Socket Housing */}
        <rect
          x="-22"
          y="-35"
          width="44"
          height="70"
          rx="22"
          fill="#050C1A"
          stroke={primaryColor}
          strokeWidth="1.75"
          strokeOpacity="0.45"
        />

        {/* Outer Eye Soft Luminous Backlight */}
        <rect
          x="-20"
          y="-33"
          width="40"
          height="66"
          rx="20"
          fill={primaryColor}
          style={{ opacity: "var(--eye-glow, 0.18)" }}
        />

        {/* Dynamic Eyelid Group (Pure scaleY around center 0,0) */}
        <g
          style={{
            transform: `translateY(var(--cheek-y, 0px)) scaleY(calc(var(--blink-l, 1) * ${Math.max(0.1, 1 - eyeSquint)})) scale(${eyeScale})`,
            transformOrigin: "0px 0px",
          }}
        >
          {/* Gaze-Tracking Electric Blue Luminous Eye */}
          <g
            style={{
              transform: `translate(var(--pupil-x, 0px), var(--pupil-y, 0px))`,
            }}
          >
            {/* Luminous Iris Aperture */}
            <rect
              x="-17"
              y="-28"
              width="34"
              height="56"
              rx="17"
              fill="url(#overseer-luminous-core-gradient)"
              filter="url(#eye-glow-filter)"
            />

            {/* Inner Electric Blue Luminous Core (Replaced Black Pupil with Pure Glow Aperture) */}
            <ellipse
              cx="0"
              cy="0"
              rx={10 * (pupilScale || 1)}
              ry={16 * (pupilScale || 1)}
              fill="url(#overseer-inner-glow)"
              opacity="0.9"
            />

            {/* Dynamic Aperture Ring (rotates while thinking, pulses while speaking) */}
            <g
              style={{
                transform: `rotate(var(--iris-rot, 0deg)) scale(var(--iris-pulse, 1))`,
                transformOrigin: "0px 0px",
              }}
            >
              <ellipse
                cx="0"
                cy="0"
                rx={11 * (pupilScale || 1)}
                ry={17 * (pupilScale || 1)}
                fill="none"
                stroke="#93C5FD"
                strokeWidth="1.2"
                strokeDasharray="4 2"
                opacity="0.75"
              />
            </g>

            {/* Primary Specular Light Catch */}
            <ellipse
              cx="-5"
              cy="-10"
              rx="4.5"
              ry="6.5"
              fill="#FFFFFF"
              opacity="0.98"
            />

            {/* Secondary Specular Light Catch */}
            <circle
              cx="5"
              cy="9"
              r="2.2"
              fill="#FFFFFF"
              opacity="0.8"
            />
          </g>
        </g>
      </g>

      {/* RIGHT EYE CONTAINER */}
      <g transform="translate(185, 82)">
        {/* Outer Dark Socket Housing */}
        <rect
          x="-22"
          y="-35"
          width="44"
          height="70"
          rx="22"
          fill="#050C1A"
          stroke={primaryColor}
          strokeWidth="1.75"
          strokeOpacity="0.45"
        />

        {/* Outer Eye Soft Luminous Backlight */}
        <rect
          x="-20"
          y="-33"
          width="40"
          height="66"
          rx="20"
          fill={primaryColor}
          style={{ opacity: "var(--eye-glow, 0.18)" }}
        />

        {/* Dynamic Eyelid Group (Pure scaleY around center 0,0) */}
        <g
          style={{
            transform: `translateY(var(--cheek-y, 0px)) scaleY(calc(var(--blink-r, 1) * ${Math.max(0.1, 1 - eyeSquint)})) scale(${eyeScale})`,
            transformOrigin: "0px 0px",
          }}
        >
          {/* Gaze-Tracking Electric Blue Luminous Eye */}
          <g
            style={{
              transform: `translate(var(--pupil-x, 0px), var(--pupil-y, 0px))`,
            }}
          >
            {/* Luminous Iris Aperture */}
            <rect
              x="-17"
              y="-28"
              width="34"
              height="56"
              rx="17"
              fill="url(#overseer-luminous-core-gradient)"
              filter="url(#eye-glow-filter)"
            />

            {/* Inner Electric Blue Luminous Core (Replaced Black Pupil with Pure Glow Aperture) */}
            <ellipse
              cx="0"
              cy="0"
              rx={10 * (pupilScale || 1)}
              ry={16 * (pupilScale || 1)}
              fill="url(#overseer-inner-glow)"
              opacity="0.9"
            />

            {/* Dynamic Aperture Ring (rotates while thinking, pulses while speaking) */}
            <g
              style={{
                transform: `rotate(var(--iris-rot, 0deg)) scale(var(--iris-pulse, 1))`,
                transformOrigin: "0px 0px",
              }}
            >
              <ellipse
                cx="0"
                cy="0"
                rx={11 * (pupilScale || 1)}
                ry={17 * (pupilScale || 1)}
                fill="none"
                stroke="#93C5FD"
                strokeWidth="1.2"
                strokeDasharray="4 2"
                opacity="0.75"
              />
            </g>

            {/* Primary Specular Light Catch */}
            <ellipse
              cx="-5"
              cy="-10"
              rx="4.5"
              ry="6.5"
              fill="#FFFFFF"
              opacity="0.98"
            />

            {/* Secondary Specular Light Catch */}
            <circle
              cx="5"
              cy="9"
              r="2.2"
              fill="#FFFFFF"
              opacity="0.8"
            />
          </g>
        </g>
      </g>
    </g>
  );
});

OverseerEyeSystem.displayName = "OverseerEyeSystem";
