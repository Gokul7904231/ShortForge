"use client";

import React, { memo } from "react";
import type {
  FaceParameters,
  OverseerIntent,
  VoiceState,
  OverseerSentiment,
} from "@/factoryos/core/overseer/presence";
import { OverseerFace } from "./OverseerFace";
import { Eye, Mic, Brain, Activity, Layers } from "lucide-react";
import BrandIcon from "@/components/BrandIcon";
import type { AudioVisemeSample } from "./useAudioVisemeEngine";

interface OverseerHeroProps {
  faceParameters?: FaceParameters;
  intent: OverseerIntent;
  thoughtSummary?: string;
  userName?: string;
  isNewUser?: boolean;
  voiceState: VoiceState;
  sentiment?: OverseerSentiment;
  sampleRef?: React.RefObject<AudioVisemeSample>;
  activeJobsCount?: number;
  hasErrors?: boolean;
  metrics?: {
    factoryHealthPercent?: number;
    activeMissionsCount?: number;
    healthyWorkersCount?: number;
  };
  onFaceClick?: () => void;
  onQuickCommand?: (command: string) => void;
  cleanMode?: boolean;
  accentColor?: string;
  className?: string;
}

type PresenceStatus = "OBSERVING" | "LISTENING" | "THINKING" | "SPEAKING";

const STATUS_THEME: Record<PresenceStatus, { color: string; border: string; glow: string }> = {
  OBSERVING: {
    color: "#1677FF",
    border: "rgba(22, 119, 255, 0.32)",
    glow: "rgba(22, 119, 255, 0.18)",
  },
  LISTENING: {
    color: "#06B6D4",
    border: "rgba(6, 182, 212, 0.45)",
    glow: "rgba(6, 182, 212, 0.24)",
  },
  THINKING: {
    color: "#8B5CF6",
    border: "rgba(139, 92, 246, 0.45)",
    glow: "rgba(139, 92, 246, 0.24)",
  },
  SPEAKING: {
    color: "#2563EB",
    border: "rgba(37, 99, 235, 0.5)",
    glow: "rgba(37, 99, 235, 0.28)",
  },
};

export const OverseerHero: React.FC<OverseerHeroProps> = memo(({
  faceParameters,
  intent,
  thoughtSummary = "All factory systems are operating at peak efficiency.",
  userName,
  isNewUser = false,
  voiceState,
  sentiment = "neutral",
  sampleRef,
  activeJobsCount = 0,
  hasErrors = false,
  metrics,
  onFaceClick,
  onQuickCommand,
  cleanMode = false,
  accentColor = "#1677FF",
  className = "",
}) => {
  const status: PresenceStatus =
    voiceState === "SPEAKING"
      ? "SPEAKING"
      : voiceState === "LISTENING"
      ? "LISTENING"
      : voiceState === "PROCESSING" ||
        intent === "THINKING" ||
        intent === "DEEP_THINKING" ||
        intent === "VERIFYING" ||
        intent === "RECOVERING"
      ? "THINKING"
      : "OBSERVING";

  const theme = STATUS_THEME[status];

  const statusIcon =
    status === "SPEAKING" ? (
      <Activity className="w-3.5 h-3.5" style={{ color: theme.color }} />
    ) : status === "LISTENING" ? (
      <Mic className="w-3.5 h-3.5" style={{ color: theme.color }} />
    ) : status === "THINKING" ? (
      <Brain className="w-3.5 h-3.5 motion-safe:animate-pulse" style={{ color: theme.color }} />
    ) : (
      <Eye className="w-3.5 h-3.5" style={{ color: theme.color }} />
    );

  return (
    <div
      className={`flex flex-col items-center justify-center select-none text-center relative ${className}`}
      role="region"
      aria-label="Living Frontier Overseer Entity"
    >
      {/* 2. Floating Living SVG Face with Gaze Tracking & Autonomous Expressions */}
      <div
        className="relative flex items-center justify-center p-2 my-2 transition-all duration-300 group w-full max-w-[340px] sm:max-w-[400px] md:max-w-[460px] cursor-default"
      >
        <OverseerFace
          targetFaceParameters={faceParameters}
          intent={intent}
          voiceState={voiceState}
          sentiment={sentiment}
          sampleRef={sampleRef}
          activeJobsCount={activeJobsCount}
          hasErrors={hasErrors}
          width={460}
          height={280}
          enableMouseLook={true}
        />
      </div>

      {/* 3. Floating Status Pill with Smooth Semantic State Transitions */}
      <div
        className="inline-flex items-center gap-2 px-3.5 py-1.5 mt-1 rounded-full bg-black/[0.04] dark:bg-[#08101B]/80 border shadow-2xs backdrop-blur-md transition-all duration-300"
        style={{
          borderColor: theme.border,
          boxShadow: `0 0 18px ${theme.glow}`,
        }}
        role="status"
        aria-live="polite"
      >
        <span key={status} className="inline-flex items-center animate-in fade-in zoom-in-75 duration-200">
          {statusIcon}
        </span>
        <span
          key={`${status}-label`}
          className="text-[10px] sm:text-[11px] font-mono font-bold uppercase tracking-wider transition-colors duration-300 animate-in fade-in duration-200"
          style={{ color: theme.color }}
        >
          {status}
        </span>
      </div>

      {/* 4. Soft Operational Thought Narrative — new vs returning user */}
      {!cleanMode && (() => {
        const isDefaultThought =
          !thoughtSummary ||
          thoughtSummary.includes("All systems are operational") ||
          thoughtSummary.includes("All factory systems are operating");
        let displayThought = thoughtSummary;
        if (userName && isDefaultThought) {
          if (isNewUser) {
            displayThought = `Welcome to ShortForge, ${userName}! Your factory is ready — tell the Overseer what to build.`;
          } else {
            displayThought = `Welcome back, ${userName}! All systems are operational across 4 production floors.`;
          }
        }
        return (
          <p className="mt-2.5 text-xs sm:text-sm font-sans italic text-[#667085] dark:text-[#A7B0BC] max-w-lg px-4 line-clamp-2">
            &ldquo;{displayThought}&rdquo;
          </p>
        );
      })()}

      {/* 5. Contextual Quick Command Chips */}
      {!cleanMode && onQuickCommand && (
        <div className="flex flex-wrap items-center justify-center gap-2 mt-4 max-w-xl mx-auto">
          <button
            onClick={() => onQuickCommand("Create video about ")}
            className="px-3 py-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] hover:bg-[#1677FF]/10 hover:border-[#1677FF]/30 border border-black/[0.06] dark:border-white/[0.08] text-[11px] font-medium text-[#667085] dark:text-[#A8B2C1] hover:text-[#1677FF] dark:hover:text-[#60A5FA] transition-all cursor-pointer inline-flex items-center gap-1.5"
          >
            <BrandIcon className="w-3 h-3" /> Create Short
          </button>
          <button
            onClick={() => onQuickCommand("Check my 5-video quota")}
            className="px-3 py-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] hover:bg-[#1677FF]/10 hover:border-[#1677FF]/30 border border-black/[0.06] dark:border-white/[0.08] text-[11px] font-medium text-[#667085] dark:text-[#A8B2C1] hover:text-[#1677FF] dark:hover:text-[#60A5FA] transition-all cursor-pointer inline-flex items-center gap-1.5"
          >
            <Layers className="w-3 h-3" /> Check Quota
          </button>
          <button
            onClick={() => onQuickCommand("System status report")}
            className="px-3 py-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] hover:bg-[#1677FF]/10 hover:border-[#1677FF]/30 border border-black/[0.06] dark:border-white/[0.08] text-[11px] font-medium text-[#667085] dark:text-[#A8B2C1] hover:text-[#1677FF] dark:hover:text-[#60A5FA] transition-all cursor-pointer inline-flex items-center gap-1.5"
          >
            <Activity className="w-3 h-3" /> System Status
          </button>
        </div>
      )}
    </div>
  );
});

OverseerHero.displayName = "OverseerHero";
