"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type DictationState = "idle" | "recording" | "transcribing";

export interface UseVoiceDictationResult {
  state: DictationState;
  durationSec: number;
  levels: number[];
  error: string | null;
  start: () => Promise<void>;
  cancel: () => void;
  finish: () => Promise<{ text: string; latencyMs: number } | null>;
}

const WAVE_BARS = 5;

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

export function useVoiceDictation(): UseVoiceDictationResult {
  const [state, setState] = useState<DictationState>("idle");
  const [durationSec, setDurationSec] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(WAVE_BARS).fill(0.15));
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const cancelledRef = useRef(false);

  const cleanupMedia = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    recorderRef.current = null;
    setLevels(Array(WAVE_BARS).fill(0.15));
  }, []);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      cleanupMedia();
    };
  }, [cleanupMedia]);

  const start = useCallback(async () => {
    setError(null);
    cancelledRef.current = false;
    chunksRef.current = [];
    setDurationSec(0);

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Microphone API is not available in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (cancelledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const mimeType = pickMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorderRef.current = recorder;
      recorder.start(150);
      setState("recording");

      const startedAt = Date.now();
      timerRef.current = setInterval(() => {
        setDurationSec(Math.floor((Date.now() - startedAt) / 1000));
      }, 250);

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.75;
        src.connect(analyser);
        const bins = new Uint8Array(analyser.frequencyBinCount);

        const levelTimer = setInterval(() => {
          analyser.getByteFrequencyData(bins);
          const next = Array.from({ length: WAVE_BARS }, (_, i) => {
            const v = (bins[i * 2 + 1] || 0) / 255;
            return Math.max(0.15, Math.min(1, v));
          });
          setLevels(next);
        }, 120);
        // Reuse rafRef slot isn't needed; clean up via audioCtx close handler
        ctx.addEventListener("statechange", () => {
          if (ctx.state === "closed") clearInterval(levelTimer);
        });
      }
    } catch (err: any) {
      cleanupMedia();
      setState("idle");
      setError(
        err?.name === "NotAllowedError"
          ? "Microphone permission denied."
          : err?.message || "Could not start microphone."
      );
    }
  }, [cleanupMedia]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {}
    }
    chunksRef.current = [];
    cleanupMedia();
    setState("idle");
    setDurationSec(0);
  }, [cleanupMedia]);

  const finish = useCallback(async (): Promise<{ text: string; latencyMs: number } | null> => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      cleanupMedia();
      setState("idle");
      return null;
    }

    const blob = await new Promise<Blob>((resolve) => {
      const handleStop = () => {
        const mime = recorder.mimeType || "audio/webm";
        resolve(new Blob(chunksRef.current, { type: mime }));
      };
      recorder.addEventListener("stop", handleStop, { once: true });
      recorder.stop();
    });

    cleanupMedia();
    setState("transcribing");

    try {
      const form = new FormData();
      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      form.append("audio", blob, `dictation.${ext}`);

      const res = await fetch("/api/overseer/transcribe", {
        method: "POST",
        body: form,
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data?.error || `Transcription failed (${res.status}).`);
        return null;
      }

      return { text: (data.text || "").trim(), latencyMs: Number(data.latencyMs) || 0 };
    } catch (err: any) {
      setError(err?.message || "Network error during transcription.");
      return null;
    } finally {
      chunksRef.current = [];
      setDurationSec(0);
      setState("idle");
    }
  }, [cleanupMedia]);

  return { state, durationSec, levels, error, start, cancel, finish };
}
