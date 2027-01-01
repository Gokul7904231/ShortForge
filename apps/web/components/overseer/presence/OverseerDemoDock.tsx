"use client";

import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  Mic,
  Send,
  Square,
  ChevronDown,
  ChevronUp,
  Loader2,
  Volume2,
  X,
  Check,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { useVoiceDictation } from "./useVoiceDictation";
import { KOKORO_NARRATOR_VOICES } from "@/lib/kokoro-voices";

export interface OverseerDemoDockProps {
  onSendPrompt: (text: string) => void | Promise<void>;
  onListeningChange?: (listening: boolean) => void;
  onStopAudio?: () => void;
  isLoading?: boolean;
  isSpeaking?: boolean;
  selectedVoice: string;
  onVoiceChange: (voice: string) => void;
  voices?: readonly string[];
  clonedVoiceMode?: boolean;
  onClonedVoiceModeChange?: (mode: boolean) => void;
  clonedVoiceAvailable?: boolean;
  cleanRecordingMode?: boolean;
  onCleanRecordingModeChange?: (mode: boolean) => void;
  audioError?: string | null;
  onClearAudioError?: () => void;
  accentColor?: string;
  className?: string;
}

const DEFAULT_VOICES = KOKORO_NARRATOR_VOICES;
const CLONED_VOICE_VALUE = "__cloned_gokul__";

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const OverseerDemoDock: React.FC<OverseerDemoDockProps> = memo(({
  onSendPrompt,
  onListeningChange,
  onStopAudio,
  isLoading = false,
  isSpeaking = false,
  selectedVoice,
  onVoiceChange,
  voices = DEFAULT_VOICES,
  clonedVoiceMode = false,
  onClonedVoiceModeChange,
  cleanRecordingMode = false,
  onCleanRecordingModeChange,
  audioError = null,
  onClearAudioError,
  className = "",
}) => {
  const [inputText, setInputText] = useState("");
  const [isCollapsed, setIsCollapsed] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const dictation = useVoiceDictation();
  const isRecording = dictation.state === "recording";
  const isTranscribing = dictation.state === "transcribing";

  useEffect(() => {
    onListeningChange?.(isRecording);
  }, [isRecording, onListeningChange]);

  // Alt+R toggles clean focus/recording mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "r" || e.key === "R")) {
        e.preventDefault();
        onCleanRecordingModeChange?.(!cleanRecordingMode);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cleanRecordingMode, onCleanRecordingModeChange]);

  const submitText = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text) return;
      if (isSpeaking) onStopAudio?.();
      setInputText("");
      await onSendPrompt(text);
    },
    [isSpeaking, onSendPrompt, onStopAudio]
  );

  const handleStartMic = useCallback(async () => {
    if (isSpeaking) onStopAudio?.();
    await dictation.start();
  }, [dictation, isSpeaking, onStopAudio]);

  const handleFinishMic = useCallback(async () => {
    const result = await dictation.finish();
    if (!result?.text) return;
    await submitText(result.text);
  }, [dictation, submitText]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (isRecording) {
        await handleFinishMic();
        return;
      }
      await submitText(inputText);
    },
    [handleFinishMic, inputText, isRecording, submitText]
  );

  const handleVoiceSelect = (value: string) => {
    if (value === CLONED_VOICE_VALUE) {
      onClonedVoiceModeChange?.(true);
    } else {
      onClonedVoiceModeChange?.(false);
      onVoiceChange(value);
    }
  };

  const errorText = audioError || dictation.error;

  return (
    <div className={`w-full max-w-3xl mx-auto ${className}`}>
      <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white/90 dark:bg-[#070E18]/92 backdrop-blur-xl shadow-[0_10px_40px_rgba(0,0,0,0.10)] dark:shadow-[0_10px_45px_rgba(0,0,0,0.45)] overflow-hidden transition-all duration-300">
        {/* Primary row: clean single-row Gemini-style composer */}
        <div className="flex items-center gap-1.5 sm:gap-2 p-2">
          {isRecording ? (
            <div className="flex-1 min-w-0 flex items-center gap-2.5 h-9 px-3 rounded-xl bg-rose-500/10 border border-rose-500/35">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
              <span className="text-[11px] font-mono font-semibold text-rose-600 dark:text-rose-300 tabular-nums shrink-0">
                {formatTimer(dictation.durationSec)}
              </span>
              <div className="flex-1 flex items-center gap-1 h-5" aria-hidden="true">
                {dictation.levels.map((lvl, idx) => (
                  <span
                    key={idx}
                    className="w-1 rounded-full bg-rose-500/80 transition-all duration-100"
                    style={{ height: `${Math.round(lvl * 18)}px` }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={dictation.cancel}
                aria-label="Cancel recording"
                className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-[#667085] dark:text-[#B8C4D9] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleFinishMic}
                aria-label="Finish and transcribe"
                className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-[#1677FF] text-white hover:bg-[#0F63D8] cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : isTranscribing ? (
            <div className="flex-1 min-w-0 flex items-center gap-2 h-9 px-3 rounded-xl bg-[#1677FF]/10 border border-[#1677FF]/30 text-xs font-medium text-[#1677FF] dark:text-[#7CB4FF]">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Transcribing...</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="flex-1 min-w-0 flex items-center gap-1.5">
              <input
                ref={inputRef}
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Ask Overseer..."
                disabled={isLoading}
                aria-label="Quick prompt for Overseer"
                className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] outline-none text-xs sm:text-[13px] text-[#111827] dark:text-[#F5F7FA] placeholder:text-[#98A2B3] dark:placeholder:text-[#66758C] focus:border-[#1677FF]/60 focus:ring-2 focus:ring-[#1677FF]/15 transition-all font-sans"
              />
              <button
                type="button"
                onClick={handleStartMic}
                aria-label="Dictate message"
                className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-black/[0.035] dark:bg-white/[0.045] border border-black/[0.08] dark:border-white/[0.1] text-[#475467] dark:text-[#B8C4D9] hover:border-[#1677FF]/40 hover:text-[#1677FF] dark:hover:text-[#7CB4FF] transition-all cursor-pointer active:scale-95 shrink-0"
              >
                <Mic className="w-3.5 h-3.5" />
              </button>
              <button
                type="submit"
                disabled={!inputText.trim() || isLoading}
                aria-label="Send prompt to Overseer"
                className={`inline-flex items-center justify-center w-9 h-9 rounded-xl transition-all duration-150 shrink-0 ${
                  inputText.trim() && !isLoading
                    ? "bg-[#1677FF] text-white hover:bg-[#0F63D8] shadow-[0_0_16px_rgba(22,119,255,0.3)] cursor-pointer active:scale-95"
                    : "bg-black/[0.04] dark:bg-white/[0.05] text-[#98A2B3] dark:text-[#5B6B82] cursor-not-allowed"
                }`}
              >
                {isLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={() => onCleanRecordingModeChange?.(!cleanRecordingMode)}
            aria-pressed={cleanRecordingMode}
            title="Toggle focus mode (Alt+R)"
            aria-label={cleanRecordingMode ? "Exit focus mode" : "Enter focus mode"}
            className="inline-flex items-center justify-center w-8 h-9 rounded-xl text-[#667085] dark:text-[#9FB0C8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          >
            {cleanRecordingMode ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsCollapsed((v) => !v)}
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? "Expand Overseer dock" : "Collapse Overseer dock"}
            className="inline-flex items-center justify-center w-8 h-9 rounded-xl text-[#667085] dark:text-[#9FB0C8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          >
            {isCollapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        {/* Minimal secondary row: Voice selector + Stop when speaking */}
        {!isCollapsed && (
          <div className="px-2 sm:px-2.5 pb-2.5 pt-2 border-t border-black/[0.05] dark:border-white/[0.07] flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <label className="inline-flex items-center gap-1.5 h-7 px-2 rounded-lg border border-black/[0.06] dark:border-white/[0.08] bg-black/[0.025] dark:bg-white/[0.04] text-[10px] font-mono text-[#667085] dark:text-[#9FB0C8]">
                <Volume2 className="w-3 h-3 text-[#1677FF]" />
                <span className="hidden sm:inline">Voice</span>
                <select
                  value={clonedVoiceMode ? CLONED_VOICE_VALUE : selectedVoice}
                  onChange={(e) => handleVoiceSelect(e.target.value)}
                  aria-label="Voice selector"
                  className="bg-transparent outline-none text-[10px] font-mono font-semibold text-[#111827] dark:text-[#E6EEF9] cursor-pointer dark:[color-scheme:dark]"
                >
                  <option value={CLONED_VOICE_VALUE} className="bg-white dark:bg-[#0A1220]">
                    Gokul (Cloned)
                  </option>
                  {voices.map((voice) => (
                    <option key={voice} value={voice} className="bg-white dark:bg-[#0A1220]">
                      {voice}
                    </option>
                  ))}
                </select>
              </label>

              {isSpeaking && onStopAudio && (
                <button
                  type="button"
                  onClick={onStopAudio}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-[#EF4444]/35 bg-[#EF4444]/10 text-[10px] font-semibold text-[#DC2626] dark:text-[#FCA5A5] hover:bg-[#EF4444]/15 transition-colors cursor-pointer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  Stop
                </button>
              )}
            </div>

            {errorText && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[10px] text-rose-600 dark:text-rose-300">
                <span className="truncate">{errorText}</span>
                {audioError && onClearAudioError && (
                  <button
                    type="button"
                    onClick={onClearAudioError}
                    className="text-[10px] font-semibold underline cursor-pointer shrink-0"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

OverseerDemoDock.displayName = "OverseerDemoDock";
