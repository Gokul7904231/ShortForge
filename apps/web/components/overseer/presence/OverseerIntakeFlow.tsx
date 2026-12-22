"use client";

import React from "react";
import { Check, Edit3, RefreshCw, X } from "lucide-react";

export const V1_CONTENT_ENGINES = [
  { id: "quiz", label: "Quiz", keywords: ["quiz", "trivia", "question"] },
  { id: "gk", label: "GK", keywords: ["gk", "general knowledge", "fact"] },
  { id: "history", label: "History", keywords: ["history", "ancient", "war", "empire"] },
  { id: "coding", label: "Coding", keywords: ["coding", "code", "programming", "python", "js", "dev"] },
  { id: "motivation", label: "Motivation", keywords: ["motivation", "inspire", "discipline", "grind"] },
  { id: "psychology", label: "Psychology", keywords: ["psychology", "mind", "bias", "behavior"] },
  { id: "news", label: "News", keywords: ["news", "breaking", "update", "headline"] },
  { id: "reddit", label: "Reddit", keywords: ["reddit", "aita", "thread", "askreddit"] },
  { id: "story", label: "Story", keywords: ["story", "tale", "narrative", "mystery"] },
  { id: "guess_flag", label: "Guess Flag", keywords: ["flag", "country flag", "guess flag"] },
  { id: "guess_logo", label: "Guess Logo", keywords: ["logo", "brand logo", "guess logo"] },
] as const;

export type V1EngineId = (typeof V1_CONTENT_ENGINES)[number]["id"];

export type IntakeStage = "idle" | "engine_confirm" | "script_confirm" | "launching";

export interface IntakeState {
  stage: IntakeStage;
  topic: string;
  engineId: V1EngineId;
  draftScript: string;
  error: string | null;
}

export const INITIAL_INTAKE_STATE: IntakeState = {
  stage: "idle",
  topic: "",
  engineId: "quiz",
  draftScript: "",
  error: null,
};

export function isVideoCreateIntent(text: string): boolean {
  return /\b(make|create|generate|produce|build|launch)\b.*\b(short|video|reel|clip|quiz|gk|story)\b/i.test(
    text.trim()
  );
}

export function detectEngineFromText(text: string): V1EngineId {
  const lower = text.toLowerCase();
  for (const engine of V1_CONTENT_ENGINES) {
    if (engine.keywords.some((kw) => lower.includes(kw))) return engine.id;
  }
  return "quiz";
}

export function buildDraftScript(topic: string, engineId: V1EngineId): string {
  const engine = V1_CONTENT_ENGINES.find((e) => e.id === engineId)?.label ?? "Quiz";
  return `[${engine}] Hook: Can you solve this about "${topic}"?\n1. Setup: Quick 3-second tension builder.\n2. Core beat: High-retention visual reveal + crisp captions.\n3. CTA: Comment your score below before time runs out.`;
}

interface OverseerIntakeFlowProps {
  state: IntakeState;
  onSelectEngine: (engineId: V1EngineId) => void;
  onDraftScriptChange: (script: string) => void;
  onApproveLaunch: () => void;
  onReviseScript: () => void;
  onChangeEngine: () => void;
  onCancel: () => void;
}

export const OverseerIntakeFlow: React.FC<OverseerIntakeFlowProps> = ({
  state,
  onSelectEngine,
  onDraftScriptChange,
  onApproveLaunch,
  onReviseScript,
  onChangeEngine,
  onCancel,
}) => {
  if (state.stage === "idle") return null;

  const activeEngine = V1_CONTENT_ENGINES.find((e) => e.id === state.engineId) ?? V1_CONTENT_ENGINES[0];

  return (
    <div
      className="w-full max-w-2xl mx-auto rounded-2xl border border-white/10 bg-[#05070B]/95 p-4 text-xs text-[#F5F7FA] shadow-xl backdrop-blur-md"
      style={{ fontFamily: "Inter, system-ui, sans-serif" }}
    >
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          <span className="h-2 w-2 rounded-full bg-[#0A84FF] shrink-0" />
          <span className="font-semibold truncate">
            Overseer Intake · {activeEngine.label}
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel intake"
          className="p-1 rounded-md text-[#A8B2C1] hover:text-white hover:bg-white/10 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Engine Chips */}
      <div className="flex flex-wrap gap-1.5 pt-3">
        {V1_CONTENT_ENGINES.map((engine) => {
          const selected = engine.id === state.engineId;
          return (
            <button
              key={engine.id}
              type="button"
              onClick={() => onSelectEngine(engine.id)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer border ${
                selected
                  ? "bg-[#0A84FF]/20 border-[#0A84FF] text-white"
                  : "bg-white/[0.03] border-white/10 text-[#A8B2C1] hover:text-white hover:border-white/25"
              }`}
            >
              {engine.label}
            </button>
          );
        })}
      </div>

      {/* Script Preview & Confirmation */}
      <div className="mt-3 space-y-2">
        <p className="text-[11px] text-[#A8B2C1]">
          {state.stage === "launching"
            ? "Dispatching to canonical /api/generate-video pipeline..."
            : "Is this script okay? Say 'launch' or click Approve to start the factory."}
        </p>
        <textarea
          value={state.draftScript}
          onChange={(e) => onDraftScriptChange(e.target.value)}
          rows={4}
          aria-label="Draft script preview"
          className="w-full rounded-xl bg-black/40 border border-white/10 p-2.5 text-[11px] leading-relaxed text-[#E5E7EB] outline-none focus:border-[#0A84FF] resize-none"
          style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace" }}
        />
      </div>

      {state.error && (
        <p className="mt-2 text-[11px] text-rose-400">{state.error}</p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onApproveLaunch}
          disabled={state.stage === "launching" || !state.draftScript.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0A84FF] text-white font-semibold hover:bg-[#0A84FF]/90 disabled:opacity-50 cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          {state.stage === "launching" ? "Launching..." : "Approve & Launch"}
        </button>
        <button
          type="button"
          onClick={onReviseScript}
          disabled={state.stage === "launching"}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-[#E5E7EB] hover:bg-white/10 cursor-pointer"
        >
          <Edit3 className="w-3.5 h-3.5" />
          Revise Script
        </button>
        <button
          type="button"
          onClick={onChangeEngine}
          disabled={state.stage === "launching"}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-[#E5E7EB] hover:bg-white/10 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Change Engine
        </button>
      </div>
    </div>
  );
};
