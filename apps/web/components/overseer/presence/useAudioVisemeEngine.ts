"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type Viseme = "REST" | "AA" | "OH" | "EE" | "FV" | "MM";

export interface AudioVisemeSample {
  mouthOpen: number; // 0..1
  mouthWidth: number; // 0..1
  viseme: Viseme;
  energy: number; // 0..1
  rms: number; // 0..1
  low: number;
  mid: number;
  high: number;
}

export interface AudioVisemeTelemetry {
  ttfaMs: number | null;
  viseme: Viseme;
  rms: number;
  energy: number;
  engine: "Rhubarb" | "Wawa";
}

export interface UseAudioVisemeEngineOptions {
  onPlaybackStart?: () => void;
  onPlaybackEnd?: () => void;
  onError?: (message: string) => void;
}

function createRestSample(): AudioVisemeSample {
  return { mouthOpen: 0, mouthWidth: 0.5, viseme: "REST", energy: 0, rms: 0, low: 0, mid: 0, high: 0 };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function damp(current: number, target: number, attack: number, release: number): number {
  return current + (target - current) * (target > current ? attack : release);
}

const VISEME_WIDTH: Record<Viseme, number> = {
  REST: 0.5,
  AA: 0.62,
  OH: 0.34,
  EE: 0.82,
  FV: 0.56,
  MM: 0.42,
};

function cleanSpeechText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_#`>]/g, "")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/\s+/g, " ")
    .trim();
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

type DecodedResult = { ok: boolean; buffer?: AudioBuffer; error?: Error };

export function useAudioVisemeEngine(options: UseAudioVisemeEngineOptions = {}) {
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const timeDataRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const freqDataRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const abortRef = useRef<AbortController | null>(null);
  const tokenRef = useRef(0);
  const playingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const ttfaRef = useRef<number | null>(null);
  const lastEmitRef = useRef(0);
  const lastVisemeRef = useRef<Viseme>("REST");
  const gateOpenRef = useRef(false);
  const smoothedRef = useRef({
    rms: 0,
    low: 0,
    mid: 0,
    high: 0,
    energy: 0,
    mouthOpen: 0,
    mouthWidth: 0.5,
  });

  const sampleRef = useRef<AudioVisemeSample>(createRestSample());
  const [isPlaying, setIsPlaying] = useState(false);
  const [telemetry, setTelemetry] = useState<AudioVisemeTelemetry>({
    ttfaMs: null,
    viseme: "REST",
    rms: 0,
    energy: 0,
    engine: "Wawa",
  });
  const [error, setError] = useState<string | null>(null);

  const ensureAudioGraph = useCallback((): { ctx: AudioContext; analyser: AnalyserNode } | null => {
    if (typeof window === "undefined") return null;
    try {
      if (!audioCtxRef.current) {
        const AudioCtx: typeof AudioContext =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        const ctx = new AudioCtx();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.55;
        analyser.minDecibels = -90;
        analyser.maxDecibels = -10;
        analyser.connect(ctx.destination);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
        timeDataRef.current = new Float32Array(analyser.fftSize);
        freqDataRef.current = new Float32Array(analyser.frequencyBinCount);
      }
      const ctx = audioCtxRef.current;
      const analyser = analyserRef.current;
      if (!ctx || !analyser) return null;
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      return { ctx, analyser };
    } catch {
      return null;
    }
  }, []);

  const prime = useCallback(() => {
    ensureAudioGraph();
  }, [ensureAudioGraph]);

  const resetSample = useCallback(() => {
    sampleRef.current = createRestSample();
    smoothedRef.current = { rms: 0, low: 0, mid: 0, high: 0, energy: 0, mouthOpen: 0, mouthWidth: 0.5 };
    lastVisemeRef.current = "REST";
    gateOpenRef.current = false;
  }, []);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startAnalysisLoop = useCallback(() => {
    if (rafRef.current !== null) return;
    const loop = () => {
      if (!playingRef.current) {
        rafRef.current = null;
        return;
      }
      const analyser = analyserRef.current;
      const ctx = audioCtxRef.current;
      const timeData = timeDataRef.current;
      const freqData = freqDataRef.current;
      if (!analyser || !ctx || !timeData || !freqData) {
        rafRef.current = null;
        return;
      }

      analyser.getFloatTimeDomainData(timeData);
      analyser.getFloatFrequencyData(freqData);

      let sumSq = 0;
      for (let i = 0; i < timeData.length; i++) sumSq += timeData[i] * timeData[i];
      const rmsRaw = Math.sqrt(sumSq / timeData.length);
      const rmsTarget = clamp01(rmsRaw * 3.4);

      const binHz = ctx.sampleRate / 2 / freqData.length;
      // RMS amplitude per formant band: ratios stay valid across voice pitches.
      const bandRms = (minHz: number, maxHz: number) => {
        const start = Math.max(0, Math.floor(minHz / binHz));
        const end = Math.min(freqData.length, Math.max(start + 1, Math.ceil(maxHz / binHz)));
        let sumSqBand = 0;
        for (let i = start; i < end; i++) {
          const db = Math.max(-100, Math.min(0, freqData[i]));
          const mag = Math.pow(10, db / 20);
          sumSqBand += mag * mag;
        }
        return Math.sqrt(sumSqBand / (end - start));
      };
      const lowRaw = bandRms(100, 450);
      const midRaw = bandRms(450, 1800);
      const highRaw = bandRms(1800, 4500);
      const lowTarget = clamp01(lowRaw * 10);
      const midTarget = clamp01(midRaw * 10);
      const highTarget = clamp01(highRaw * 10);

      // Hysteresis noise gate: opens on speech, closes cleanly in pauses.
      const GATE_OPEN = 0.042;
      const GATE_CLOSE = 0.026;
      if (gateOpenRef.current) {
        if (rmsTarget < GATE_CLOSE) gateOpenRef.current = false;
      } else if (rmsTarget > GATE_OPEN) {
        gateOpenRef.current = true;
      }
      const gateOpen = gateOpenRef.current;

      const s = smoothedRef.current;
      s.rms = damp(s.rms, gateOpen ? rmsTarget : 0, 0.55, gateOpen ? 0.1 : 0.32);
      s.low = damp(s.low, lowTarget, 0.55, 0.3);
      s.mid = damp(s.mid, midTarget, 0.55, 0.3);
      s.high = damp(s.high, highTarget, 0.62, 0.3);

      const energyTarget = gateOpen
        ? clamp01(s.rms * 0.85 + (s.low * 0.35 + s.mid * 0.55 + s.high * 0.22) * 0.55)
        : 0;
      s.energy = damp(s.energy, energyTarget, 0.5, 0.12);

      const total = lowRaw + midRaw + highRaw + 1e-9;
      const lowRatio = lowRaw / total;
      const midRatio = midRaw / total;
      const highRatio = highRaw / total;

      let viseme: Viseme = "REST";
      if (!gateOpen) {
        viseme = s.rms < 0.018 ? "REST" : "MM";
      } else if (highRatio > 0.22 || (highRatio > 0.17 && highRaw > lowRaw * 0.45)) {
        // Unvoiced fricative hiss (F/V/S/SH) dominated by the high band.
        viseme = "FV";
      } else if (midRatio > 0.3) {
        // Front vowel (EE/EH/I) with a strong F2 formant.
        viseme = "EE";
      } else if (midRatio < 0.16) {
        // Rounded back vowel (OH/OO/U) with weak mid formant energy.
        viseme = "OH";
      } else {
        // Open vowel (AA/AH) with balanced low + mid formants.
        viseme = "AA";
      }

      const drive = clamp01(s.rms * 0.85 + s.low * 0.35 + s.mid * 0.45 + s.high * 0.12);
      let openTarget = 0;
      if (gateOpen) {
        switch (viseme) {
          case "FV":
            openTarget = drive * 0.32 + 0.05;
            break;
          case "MM":
            openTarget = drive * 0.2;
            break;
          case "EE":
            openTarget = drive * 0.9 + 0.14;
            break;
          case "OH":
            openTarget = drive * 1.05 + 0.18;
            break;
          case "AA":
          default:
            openTarget = drive * 1.15 + 0.2;
            break;
        }
        openTarget = clamp01(openTarget);
      }
      s.mouthOpen = damp(s.mouthOpen, openTarget, gateOpen ? 0.62 : 0.3, gateOpen ? 0.24 : 0.32);

      s.mouthWidth = damp(s.mouthWidth, VISEME_WIDTH[viseme], 0.26, 0.16);

      sampleRef.current = {
        mouthOpen: clamp01(s.mouthOpen),
        mouthWidth: clamp01(s.mouthWidth),
        viseme,
        energy: clamp01(s.energy),
        rms: s.rms,
        low: s.low,
        mid: s.mid,
        high: s.high,
      };

      const now = performance.now();
      if (viseme !== lastVisemeRef.current || now - lastEmitRef.current > 100) {
        lastVisemeRef.current = viseme;
        lastEmitRef.current = now;
        setTelemetry({
          ttfaMs: ttfaRef.current,
          viseme,
          rms: Number(s.rms.toFixed(3)),
          energy: Number(s.energy.toFixed(2)),
          engine: "Wawa",
        });
      }

      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, []);

  const stopActiveSources = useCallback(() => {
    sourcesRef.current.forEach((source) => {
      try {
        source.stop();
      } catch {
        // already stopped
      }
    });
    sourcesRef.current.clear();
  }, []);

  const hardStop = useCallback(
    (notify: boolean) => {
      tokenRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      stopActiveSources();
      stopLoop();
      const wasPlaying = playingRef.current;
      playingRef.current = false;
      resetSample();
      setIsPlaying(false);
      setTelemetry((prev) => ({ ...prev, viseme: "REST", rms: 0, energy: 0 }));
      if (notify && wasPlaying) callbacksRef.current.onPlaybackEnd?.();
    },
    [resetSample, stopActiveSources, stopLoop]
  );

  const cancel = useCallback(() => {
    hardStop(true);
  }, [hardStop]);

  const clearError = useCallback(() => setError(null), []);

  const playBuffer = useCallback(
    (ctx: AudioContext, analyser: AnalyserNode, buffer: AudioBuffer, token: number): Promise<void> =>
      new Promise((resolve) => {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(analyser);
        sourcesRef.current.add(source);
        source.onended = () => {
          sourcesRef.current.delete(source);
          resolve();
        };
        try {
          source.start();
        } catch {
          sourcesRef.current.delete(source);
          resolve();
          return;
        }
        if (token !== tokenRef.current) {
          try {
            source.stop();
          } catch {
            // already stopped
          }
        }
      }),
    []
  );

  const finishCurrent = useCallback(
    (token: number) => {
      if (token !== tokenRef.current) return;
      playingRef.current = false;
      stopActiveSources();
      stopLoop();
      resetSample();
      setIsPlaying(false);
      setTelemetry((prev) => ({ ...prev, viseme: "REST", rms: 0, energy: 0 }));
      callbacksRef.current.onPlaybackEnd?.();
    },
    [resetSample, stopActiveSources, stopLoop]
  );

  const failCurrent = useCallback((token: number, err: unknown) => {
    if (token !== tokenRef.current) return;
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    if (isAbort) return;
    const message = err instanceof Error ? err.message : "Voice playback failed";
    setError(message);
    callbacksRef.current.onError?.(message);
  }, []);

  const speakText = useCallback(
    (text: string, voice: string = "af_heart") => {
      const clean = cleanSpeechText(text);
      if (!clean) return;
      const sentences = splitSentences(clean);
      if (sentences.length === 0) return;

      const graph = ensureAudioGraph();
      hardStop(true);
      if (!graph) {
        const message = "Web Audio API is not available in this browser.";
        setError(message);
        callbacksRef.current.onError?.(message);
        return;
      }

      const { ctx, analyser } = graph;
      const abort = new AbortController();
      abortRef.current = abort;
      const token = ++tokenRef.current;
      const startedAt = performance.now();
      ttfaRef.current = null;
      setError(null);

      const decodedPromises: Array<Promise<DecodedResult>> = sentences.map(async (sentence) => {
        try {
          const res = await fetch("/api/overseer/speak", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: sentence, voice }),
            signal: abort.signal,
          });
          if (!res.ok) {
            let message = `TTS request failed (${res.status})`;
            try {
              const payload = await res.json();
              if (payload?.error) message = String(payload.error);
            } catch {
              // keep status message
            }
            throw new Error(message);
          }
          const arrayBuffer = await res.arrayBuffer();
          const buffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
          return { ok: true, buffer };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err : new Error(String(err)) };
        }
      });

      playingRef.current = true;
      startAnalysisLoop();

      void (async () => {
        let started = false;
        try {
          for (let i = 0; i < decodedPromises.length; i++) {
            const result = await decodedPromises[i];
            if (token !== tokenRef.current || abort.signal.aborted) return;
            if (!result.ok || !result.buffer) throw result.error || new Error("Failed to decode synthesized audio");
            if (!started) {
              started = true;
              const ttfaMs = Math.round(performance.now() - startedAt);
              ttfaRef.current = ttfaMs;
              setIsPlaying(true);
              setTelemetry((prev) => ({ ...prev, ttfaMs }));
              callbacksRef.current.onPlaybackStart?.();
            }
            await playBuffer(ctx, analyser, result.buffer, token);
            if (token !== tokenRef.current || abort.signal.aborted) return;
          }
        } catch (err) {
          failCurrent(token, err);
        } finally {
          finishCurrent(token);
        }
      })();
    },
    [ensureAudioGraph, hardStop, playBuffer, failCurrent, finishCurrent, startAnalysisLoop]
  );

  const playEncoded = useCallback(
    (load: (signal: AbortSignal) => Promise<ArrayBuffer>) => {
      const graph = ensureAudioGraph();
      hardStop(true);
      if (!graph) {
        const message = "Web Audio API is not available in this browser.";
        setError(message);
        callbacksRef.current.onError?.(message);
        return;
      }
      const { ctx, analyser } = graph;
      const token = ++tokenRef.current;
      const abort = new AbortController();
      abortRef.current = abort;
      const startedAt = performance.now();
      ttfaRef.current = null;
      setError(null);

      void (async () => {
        let started = false;
        try {
          const arrayBuffer = await load(abort.signal);
          if (token !== tokenRef.current) return;
          const buffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
          if (token !== tokenRef.current) return;
          playingRef.current = true;
          startAnalysisLoop();
          started = true;
          const ttfaMs = Math.round(performance.now() - startedAt);
          ttfaRef.current = ttfaMs;
          setIsPlaying(true);
          setTelemetry((prev) => ({ ...prev, ttfaMs }));
          callbacksRef.current.onPlaybackStart?.();
          await playBuffer(ctx, analyser, buffer, token);
        } catch (err) {
          failCurrent(token, err);
        } finally {
          if (token === tokenRef.current) {
            if (started) finishCurrent(token);
            else {
              playingRef.current = false;
              stopLoop();
              resetSample();
              setIsPlaying(false);
            }
          }
        }
      })();
    },
    [ensureAudioGraph, hardStop, playBuffer, failCurrent, finishCurrent, startAnalysisLoop, stopLoop, resetSample]
  );

  const playWavUrl = useCallback(
    (url: string) => {
      playEncoded(async (signal) => {
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error(`Cloned voice audio not found (${res.status})`);
        return res.arrayBuffer();
      });
    },
    [playEncoded]
  );

  useEffect(() => {
    return () => {
      tokenRef.current += 1;
      abortRef.current?.abort();
      stopActiveSources();
      stopLoop();
      playingRef.current = false;
      audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    };
  }, [stopActiveSources, stopLoop]);

  return {
    speakText,
    playWavUrl,
    cancel,
    prime,
    clearError,
    sampleRef,
    isPlaying,
    telemetry,
    error,
  };
}

export type AudioVisemeEngine = ReturnType<typeof useAudioVisemeEngine>;
