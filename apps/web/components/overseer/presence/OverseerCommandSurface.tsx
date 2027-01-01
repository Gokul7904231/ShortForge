"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from "react";
import { createPortal } from "react-dom";
import type {
  OverseerPresenceEnvelope,
  VoiceState,
  OverseerSentiment,
} from "@/factoryos/core/overseer/presence";
import { OVERSEER_EXPRESSION_PRESETS } from "@/factoryos/core/overseer/presence/OverseerExpressionPresets";
import dynamic from "next/dynamic";
import { OverseerHero } from "./OverseerHero";
import { OverseerConversation } from "./OverseerConversation";
import { OverseerModeBar } from "./OverseerModeBar";
import { OverseerDemoDock } from "./OverseerDemoDock";
import { useAudioVisemeEngine } from "./useAudioVisemeEngine";
import type {
  DisclosurePanel,
  OperationalStateData,
} from "./OverseerProgressiveDisclosure";
import type { FactoryMetrics } from "./OverseerMetricsHUD";
import type { ChatMessage, OverseerMode } from "./OverseerChat";
import { Activity, Layers, ShieldCheck, Bot, X } from "lucide-react";
import { useAuth } from "@/lib/auth/hooks";
import { useOSStore } from "@/lib/os-store";
import { subscribeOsStream } from "@/lib/sse/os-stream";
import { MissionRoomPanel } from "../collaboration/MissionRoomPanel";
import { AgentWorkforcePanel } from "../collaboration/AgentWorkforcePanel";
import { FleetOrchestrationPanel } from "../collaboration/FleetOrchestrationPanel";

const OverseerProgressiveDisclosure = dynamic(
  () => import("./OverseerProgressiveDisclosure").then((mod) => mod.OverseerProgressiveDisclosure),
  { ssr: false }
);

export interface OverseerCommandSurfaceProps {
  initialPresence?: OverseerPresenceEnvelope;
  className?: string;
  isDashboardEmbedded?: boolean;
}

export const OverseerCommandSurface: React.FC<OverseerCommandSurfaceProps> = memo(({
  initialPresence,
  className = "",
  isDashboardEmbedded = false,
}) => {
  const [presence, setPresence] = useState<OverseerPresenceEnvelope>(
    initialPresence || {
      type: "overseer.presence",
      sequence: 1,
      intent: "OBSERVING",
      affect: {
        valence: 0.3,
        arousal: 0.1,
        confidence: 0.9,
        uncertainty: 0.1,
        curiosity: 0.1,
        urgency: 0.0,
        satisfaction: 0.6,
        concern: 0.0,
        frustration: 0.0,
      },
      faceParameters: OVERSEER_EXPRESSION_PRESETS.IDLE,
      voiceState: "IDLE",
      effectLevel: 2,
      thoughtSummary: "All systems are operational across 4 production floors.",
      timestamp: new Date().toISOString(),
    }
  );

  const [currentMode, setCurrentMode] = useState<OverseerMode>("CHAT");
  const [isConnected, setIsConnected] = useState(false);
  const [activePanel, setActivePanel] = useState<DisclosurePanel | null>(null);
  const [stateData, setStateData] = useState<OperationalStateData | undefined>(undefined);

  const { user } = useAuth();

  const activeUser = user;
  const activeUserName = activeUser?.name || (activeUser?.email ? activeUser.email.split("@")[0] : "");

  // New vs returning — sole, server-grounded distinction (no localStorage).
  // New = account created very recently and this is effectively the first login.
  const isNewUser = useMemo(() => {
    if (!activeUser?.createdAt) return false;
    const created = new Date(activeUser.createdAt).getTime();
    if (Number.isNaN(created)) return false;
    const rawLast: string | undefined = (activeUser as any).lastLogin || (activeUser as any).lastLoginAt;
    const last = rawLast ? new Date(rawLast).getTime() : 0;
    const ageMs = Date.now() - created;
    const NEW_WINDOW_MS = 24 * 60 * 60 * 1000; // 24h
    const FIRST_LOGIN_SLOP_MS = 5 * 60 * 1000; // 5 min
    const isFirstLogin = !rawLast || Number.isNaN(last) || Math.abs(last - created) < FIRST_LOGIN_SLOP_MS;
    if (ageMs < 10 * 60 * 1000) return true; // just signed up — always new
    if (ageMs < NEW_WINDOW_MS && isFirstLogin) return true;
    return false;
  }, [activeUser]);

  const [metrics, setMetrics] = useState<FactoryMetrics>({
    factoryHealthPercent: 100,
    factoryStatus: "ONLINE",
    activeMissionsCount: 1,
    activeCasesCount: 0,
    criticalCasesCount: 0,
    healthyWorkersCount: 4,
    totalWorkersCount: 4,
    onlineFloorsCount: 4,
    totalFloorsCount: 4,
    activeRepairsCount: 0,
  });

  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [sentiment, setSentiment] = useState<OverseerSentiment>("neutral");
  const [selectedVoice, setSelectedVoice] = useState("af_heart");
  const [clonedVoiceMode, setClonedVoiceMode] = useState(true);
  const [defaultClonedAvailable, setDefaultClonedAvailable] = useState(false);
  const [cleanRecordingMode, setCleanRecordingMode] = useState(false);
  const beatTimerRef = useRef<number | null>(null);
  const beatResolveRef = useRef<(() => void) | null>(null);
  const beatTokenRef = useRef(0);
  const clonedVoiceModeRef = useRef(true);
  const defaultClonedAvailableRef = useRef(false);
  clonedVoiceModeRef.current = clonedVoiceMode;
  defaultClonedAvailableRef.current = defaultClonedAvailable;
  const clonedVoiceReady = defaultClonedAvailable;
  const lastSequenceRef = useRef<number>(presence.sequence || 0);
  // Local turn state owns the avatar through LISTENING -> THINKING -> SPEAKING;
  // background SSE presence ticks must not clobber it mid-turn.
  const conversationCycleRef = useRef(false);
  const dictationRef = useRef(false);

  const audio = useAudioVisemeEngine({
    onPlaybackStart: () => {
      conversationCycleRef.current = true;
      setPresence((prev) => ({ ...prev, voiceState: "SPEAKING" }));
    },
    onPlaybackEnd: () => {
      conversationCycleRef.current = false;
      setPresence((prev) => ({
        ...prev,
        voiceState: prev.voiceState === "LISTENING" ? "LISTENING" : "IDLE",
        intent: prev.intent === "THINKING" ? "OBSERVING" : prev.intent,
      }));
    },
    onError: () => {
      conversationCycleRef.current = false;
      setPresence((prev) => ({
        ...prev,
        voiceState: prev.voiceState === "LISTENING" ? "LISTENING" : "IDLE",
        intent: prev.intent === "THINKING" ? "OBSERVING" : prev.intent,
      }));
    },
  });

  const quickGenerateOpen = useOSStore((s) => s.quickGenerateOpen);
  const stateInFlightRef = useRef(false);

  // Probe the default cloned voice asset once so one-take demo works without upload.
  useEffect(() => {
    let active = true;
    fetch("/demo/cloned_gokul.wav", { method: "HEAD" })
      .then((res) => {
        if (active) setDefaultClonedAvailable(res.ok);
      })
      .catch(() => {
        if (active) setDefaultClonedAvailable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!cleanRecordingMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCleanRecordingMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cleanRecordingMode]);

  const endBeat = useCallback(() => {
    if (beatTimerRef.current !== null) {
      clearTimeout(beatTimerRef.current);
      beatTimerRef.current = null;
    }
    const resolve = beatResolveRef.current;
    beatResolveRef.current = null;
    resolve?.();
  }, []);

  useEffect(() => {
    return () => {
      if (beatTimerRef.current !== null) clearTimeout(beatTimerRef.current);
      beatResolveRef.current?.();
      beatResolveRef.current = null;
      beatTokenRef.current += 1;
    };
  }, []);

  const cancelPlayback = useCallback(() => {
    beatTokenRef.current += 1;
    conversationCycleRef.current = false;
    endBeat();
    audio.cancel();
    setPresence((prev) => {
      if (prev.voiceState === "SPEAKING" || prev.voiceState === "PROCESSING" || prev.intent === "THINKING") {
        return {
          ...prev,
          voiceState: prev.voiceState === "LISTENING" ? "LISTENING" : "IDLE",
          intent: prev.intent === "THINKING" ? "OBSERVING" : prev.intent,
        };
      }
      return prev;
    });
  }, [audio.cancel, endBeat]);

  // Fetch Authoritative Operational State
  const fetchOperationalState = useCallback(async () => {
    if (stateInFlightRef.current) return;
    stateInFlightRef.current = true;
    try {
      const res = await fetch("/api/overseer/presence/state");
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setStateData(json.data);
          if (json.data.metrics) {
            setMetrics(json.data.metrics);
          }
        }
      }
    } catch (err) {
      console.warn("[OverseerCommandSurface] Failed to fetch state:", err);
    } finally {
      stateInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (quickGenerateOpen) return;
    fetchOperationalState();
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchOperationalState();
    }, 8000);
    return () => clearInterval(interval);
  }, [fetchOperationalState, quickGenerateOpen]);

  // Presence now arrives over the ONE shared OS stream — no second EventSource.
  // The stream owns reconnect backoff and pagehide/unmount teardown; we only
  // gate strictly-newer sequences into local state.
  useEffect(() => {
    if (quickGenerateOpen) {
      setIsConnected(false);
      return;
    }

    const unsubscribe = subscribeOsStream({
      onOpen: () => setIsConnected(true),
      onError: () => setIsConnected(false),
      onPresence: (envelope) => {
        // Local conversational state (listening/thinking/speaking) owns the avatar
        // for the duration of an interaction; don't let background SSE clobber it.
        if (dictationRef.current || conversationCycleRef.current) return;
        if (envelope?.sequence && envelope.sequence > lastSequenceRef.current) {
          lastSequenceRef.current = envelope.sequence;
          const next = envelope as OverseerPresenceEnvelope;
          // Browser mic/playback own LISTENING/PROCESSING; a stale server snapshot
          // must not park the idle avatar on LISTENING after a reload.
          const staleVoice = next.voiceState === "LISTENING" || next.voiceState === "PROCESSING";
          setPresence(
            staleVoice
              ? {
                  ...next,
                  voiceState: "IDLE",
                  intent: next.intent === "LISTENING" ? "OBSERVING" : next.intent,
                }
              : next
          );
        }
      },
    });

    return () => unsubscribe();
  }, [quickGenerateOpen]);

  // Command Dispatch with strict Text vs. Voice distinction
  const handleSendCommand = async (
    command: string,
    isVoice: boolean = false,
    context: string = "factory",
    modeOverride?: OverseerMode
  ) => {
    if (!command.trim() || isLoading) return;

    beatTokenRef.current += 1;
    const beatToken = beatTokenRef.current;
    endBeat();
    audio.prime();
    audio.cancel();
    conversationCycleRef.current = true;

    const activeMode = modeOverride || currentMode;
    const userMsg: ChatMessage = {
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      sender: "user",
      text: command,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);
    setPresence((prev) => ({ ...prev, voiceState: "PROCESSING", intent: "THINKING" }));

    try {
      const res = await fetch("/api/overseer/presence/interact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: command,
          isVoice,
          context,
          mode: activeMode,
          previousMessages: messages.slice(-4),
        }),
      });

      const json = await res.json();

      if (json.success) {
        const {
          answer,
          sentiment: updatedSentiment,
          evidence,
          actionsTaken,
          recommendations,
          structuredArtifact,
          panelDisclosure,
          presence: updatedPresence,
        } = json.data;

        setSentiment((updatedSentiment as OverseerSentiment) || "neutral");

        if (updatedPresence) {
          const safePresence = { ...updatedPresence, voiceState: "IDLE" as VoiceState };
          setPresence(safePresence);
          lastSequenceRef.current = safePresence.sequence;
        }

        const overseerMsg: ChatMessage = {
          id: `overseer_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          sender: "overseer",
          text: answer,
          evidence,
          actionsTaken,
          recommendations,
          structuredArtifact,
          panelDisclosure,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        };

        setMessages((prev) => [...prev, overseerMsg]);

        if (panelDisclosure) {
          setActivePanel(panelDisclosure);
        }

        if (actionsTaken && actionsTaken.length > 0) {
          fetchOperationalState();
        }

        if (beatToken !== beatTokenRef.current) return;

        const useClonedVoice =
          clonedVoiceModeRef.current && defaultClonedAvailableRef.current;

        if (useClonedVoice) {
          // Natural 0.8s thinking beat with spinning rings, then cloned WAV playback.
          setPresence((prev) => ({ ...prev, voiceState: "PROCESSING", intent: "THINKING" }));
          await new Promise<void>((resolve) => {
            endBeat();
            beatResolveRef.current = resolve;
            beatTimerRef.current = window.setTimeout(() => {
              beatTimerRef.current = null;
              beatResolveRef.current = null;
              resolve();
            }, 800);
          });
          if (beatToken !== beatTokenRef.current) return;
          audio.playWavUrl("/demo/cloned_gokul.wav");
        } else {
          // Kokoro-ONNX speech playback drives the viseme engine and avatar mouth
          const spokenText = typeof answer === "string"
            ? answer
                .replace(/```[\s\S]*?```/g, " ")
                .replace(/[*_#`>]/g, "")
                .replace(/https?:\/\/\S+/g, "link")
                .trim()
            : "";
          if (spokenText) {
            audio.speakText(spokenText, selectedVoice);
          } else {
            conversationCycleRef.current = false;
            setPresence((prev) => ({ ...prev, voiceState: "IDLE" }));
          }
        }
      } else {
        throw new Error(json.error || "Failed to query Overseer");
      }
    } catch (err: any) {
      conversationCycleRef.current = false;
      const errorMsg: ChatMessage = {
        id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        sender: "overseer",
        text: `Overseer Alert: ${err.message || "Failed to reach Overseer control plane."}`,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };
      setMessages((prev) => [...prev, errorMsg]);
      setPresence((prev) => ({
        ...prev,
        voiceState: prev.voiceState === "LISTENING" ? "LISTENING" : "IDLE",
        intent: prev.intent === "THINKING" ? "OBSERVING" : prev.intent,
      }));
    } finally {
      setIsLoading(false);
    }
  };

  const accentColor = "#1769E8";
  const primaryMissionId = stateData?.missions?.[0]?.missionId || null;

  const cleanChip = (label: string, value: string, highlight = false) => (
    <span
      key={label}
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[10px] font-mono leading-none backdrop-blur-md ${
        highlight
          ? "border-[#1677FF]/40 bg-[#1677FF]/12 text-[#1677FF] dark:text-[#7CB4FF]"
          : "border-black/[0.08] dark:border-white/[0.1] bg-white/70 dark:bg-[#070E18]/75 text-[#667085] dark:text-[#9FB0C8]"
      }`}
    >
      <span className="opacity-70">{label}:</span>
      <span className="font-semibold text-[#111827] dark:text-[#E6EEF9]">{value}</span>
    </span>
  );

  const heroNode = (
    <OverseerHero
      faceParameters={presence.faceParameters}
      intent={presence.intent}
      thoughtSummary={presence.thoughtSummary}
      userName={activeUserName}
      isNewUser={isNewUser}
      voiceState={presence.voiceState}
      sentiment={sentiment}
      sampleRef={audio.sampleRef}
      activeJobsCount={stateData?.missions?.length || 0}
      hasErrors={(metrics?.criticalCasesCount || 0) > 0}
      metrics={metrics}
      onQuickCommand={(cmd) => handleSendCommand(cmd, false)}
      cleanMode={cleanRecordingMode}
      accentColor={accentColor}
      className="w-full"
    />
  );

  const cleanTelemetryRow = (
    <div
      className="flex flex-wrap items-center justify-center gap-1.5 mt-2"
      role="status"
      aria-live="polite"
      aria-label="Clean recording telemetry"
    >
      {cleanChip(
        "STT",
        presence.voiceState === "LISTENING" ? "LIVE" : "READY",
        presence.voiceState === "LISTENING"
      )}
      {cleanChip(
        "Cloned Voice",
        clonedVoiceMode ? (clonedVoiceReady ? "ON" : "NO FILE") : "OFF",
        clonedVoiceMode && clonedVoiceReady
      )}
      {cleanChip("Engine", audio.telemetry.engine || "Wawa", audio.telemetry.viseme !== "REST")}
      {cleanChip("Viseme", audio.telemetry.viseme, audio.telemetry.viseme !== "REST")}
      {cleanChip("RMS", audio.telemetry.rms.toFixed(2))}
      {(sentiment === "alert" || sentiment === "empathetic") && (
        <span className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-amber-500/40 bg-amber-500/12 text-[10px] font-mono font-semibold text-amber-600 dark:text-amber-300">
          Handoff Ready • Context Packaged
        </span>
      )}
      <button
        type="button"
        onClick={() => setCleanRecordingMode(false)}
        aria-label="Exit Clean Recording Mode"
        title="Exit Clean Recording Mode (Esc)"
        className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[#667085] dark:text-[#9FB0C8] opacity-40 hover:opacity-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-all cursor-pointer"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );

  return (
    <>
      <div
        id="overseer-stage"
        className={`w-full flex-col items-center ${
          isDashboardEmbedded
            ? "py-2 space-y-4"
            : "min-h-[calc(100vh-6.5rem)] py-4 justify-between"
        } max-w-4xl mx-auto select-none ${cleanRecordingMode ? "hidden" : "flex"} ${className}`}
      >
        {/* 1. TOP/CENTER: GRAND LIVING OVERSEER HERO & CONVERSATION */}
        <div className="w-full flex-1 flex flex-col justify-center items-center my-auto">
          {!cleanRecordingMode && heroNode}

          {/* Flagship demo dock sits directly under the avatar/mission card (kept mounted in clean mode so dictation survives) */}
          <div className="w-full max-w-3xl mx-auto pt-3 flex flex-col items-center">
            <OverseerDemoDock
              onSendPrompt={(text) => handleSendCommand(text, false)}
              onListeningChange={(listening) => {
                if (listening) {
                  dictationRef.current = true;
                  cancelPlayback();
                  setPresence((prev) => ({ ...prev, voiceState: "LISTENING", intent: "LISTENING" }));
                } else {
                  dictationRef.current = false;
                  setPresence((prev) =>
                    prev.voiceState === "LISTENING"
                      ? { ...prev, voiceState: "IDLE", intent: prev.intent === "LISTENING" ? "OBSERVING" : prev.intent }
                      : prev
                  );
                }
              }}
              onStopAudio={cancelPlayback}
              isLoading={isLoading}
              isSpeaking={
                presence.voiceState === "SPEAKING" ||
                presence.voiceState === "PROCESSING" ||
                audio.isPlaying
              }
              selectedVoice={selectedVoice}
              onVoiceChange={setSelectedVoice}
              clonedVoiceMode={clonedVoiceMode}
              onClonedVoiceModeChange={setClonedVoiceMode}
              clonedVoiceAvailable={clonedVoiceReady}
              cleanRecordingMode={cleanRecordingMode}
              onCleanRecordingModeChange={setCleanRecordingMode}
              audioError={audio.error}
              onClearAudioError={audio.clearError}
              accentColor={accentColor}
              className="w-full"
            />
          </div>

          {!cleanRecordingMode && (
            <>
            {/* 2. INLINE FRONTIER CONVERSATION STREAM */}
            <section className="w-full max-w-2xl mx-auto mt-3">
              <OverseerConversation
                messages={messages}
                isLoading={isLoading}
                onOpenPanel={(panel) => setActivePanel(panel)}
                onQuickPrompt={(prompt, mode) => {
                  if (mode) setCurrentMode(mode);
                  handleSendCommand(prompt, false, undefined, mode);
                }}
                accentColor={accentColor}
              />
            </section>

            {/* Wave 1: shared human + agent mission collaboration surface */}
            <section className="w-full max-w-4xl mx-auto mt-5">
              <MissionRoomPanel missionId={primaryMissionId} accentColor={accentColor} />
            </section>

            {/* Wave 3: workspace-scoped, co-manageable agent workforce */}
            <section className="w-full">
              <AgentWorkforcePanel accentColor={accentColor} />
            </section>

            {/* Wave 5: reusable mission recipes + fleet activity projection */}
            <section className="w-full">
              <FleetOrchestrationPanel accentColor={accentColor} />
            </section>
          </>
        )}
      </div>

      {/* Progressive Disclosure Slide-out HUD Drawer */}
      {!cleanRecordingMode && (
        <OverseerProgressiveDisclosure
          activePanel={activePanel}
          onClose={() => setActivePanel(null)}
          stateData={stateData}
          onRefresh={fetchOperationalState}
          accentColor={accentColor}
        />
      )}
      </div>

      {cleanRecordingMode &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id="overseer-clean-stage"
            className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#F7F9FC] dark:bg-[#050A12] select-none px-4"
          >
            <style>{"nextjs-portal { display: none !important; }"}</style>
            {heroNode}
            {cleanTelemetryRow}
          </div>,
          document.body
        )}
    </>
  );
});

OverseerCommandSurface.displayName = "OverseerCommandSurface";
