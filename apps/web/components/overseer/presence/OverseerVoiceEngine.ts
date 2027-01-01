"use client";

/**
 * Overseer Voice Engine
 * Handles real-time Dictation with Web Audio API Frequency Analysis
 * and Speech Recognition for live ChatGPT-style audio visualization.
 */

const SPEECH_RMS_THRESHOLD = 0.022;
const SPEECH_MIN_MS = 220;
const SILENCE_ENDPOINT_MS = 1200;
const FINALIZE_FALLBACK_MS = 450;

export interface VoiceEngineCallbacks {
  onListeningStart?: () => void;
  onListeningEnd?: () => void;
  onInterimTranscript?: (transcript: string) => void;
  onFinalTranscript?: (transcript: string) => void;
  onVolumeChange?: (volume: number, frequencies: number[]) => void;
  onSpeakingStart?: () => void;
  onSpeakingEnd?: () => void;
  onError?: (error: string) => void;
}

export class OverseerVoiceEngine {
  private recognition: any = null;
  private isListening = false;
  private isSpeaking = false;
  private callbacks: VoiceEngineCallbacks = {};
  private mode: "dictate" | "voice_conversation" = "dictate";
  private startNotified = false;
  private endNotified = true;
  private lastInterimText = "";
  private pendingFinalizeTimer: number | null = null;
  private lastEmittedFinal = "";
  private lastEmittedFinalAt = 0;
  // Client-side endpointing: finish the turn once speech has stopped.
  private speechStartedAt = 0;
  private lastSpeechAt = 0;
  private speechAccumMs = 0;
  private lastFrameAt = 0;

  // Web Audio API Visualizer state
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaStream: MediaStream | null = null;
  private animationFrameId: number | null = null;
  private audioDataArray: Uint8Array | null = null;
  private vizTimeData: Float32Array<ArrayBuffer> | null = null;

  constructor(callbacks: VoiceEngineCallbacks = {}) {
    this.callbacks = callbacks;
    this.initSpeechRecognition();
  }

  public setCallbacks(callbacks: VoiceEngineCallbacks) {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  private initSpeechRecognition() {
    if (typeof window === "undefined") return;

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      // Single-utterance mode: Chrome otherwise keeps a continuous session open
      // forever, leaving the UI stuck on LISTENING after the user stops talking.
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = "en-US";

      recognition.onstart = () => {
        this.isListening = true;
        this.notifyListeningStart();
      };

      recognition.onresult = (event: any) => {
        let interimTranscript = "";
        let finalTranscript = "";

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalTranscript += event.results[i][0].transcript;
          } else {
            interimTranscript += event.results[i][0].transcript;
          }
        }

        if (interimTranscript) {
          this.lastInterimText = interimTranscript.trim();
          this.callbacks.onInterimTranscript?.(interimTranscript);
        }

        if (finalTranscript) {
          this.lastInterimText = "";
          this.clearPendingFinalize();
          this.emitFinal(finalTranscript);
        }
      };

      recognition.onerror = (event: any) => {
        console.warn("[OverseerVoiceEngine] Speech recognition notice:", event.error);
        if (event.error === "not-allowed" || event.error === "permission-denied") {
          this.isListening = false;
          this.resetVad();
          this.stopAudioAnalysis();
          this.callbacks.onError?.("Microphone permission was blocked. Please allow microphone access in your browser address bar.");
          this.notifyListeningEnd();
        } else if (event.error !== "no-speech" && event.error !== "aborted") {
          this.callbacks.onError?.(event.error);
        }
      };

      recognition.onend = () => {
        const wasListening = this.isListening;
        this.isListening = false;
        this.resetVad();
        this.stopAudioAnalysis();
        if (wasListening) {
          // Natural end without a final result: keep the interim transcript.
          const fallback = this.lastInterimText.trim();
          this.lastInterimText = "";
          if (fallback) this.emitFinal(fallback);
        }
        this.notifyListeningEnd();
      };

      this.recognition = recognition;
    }
  }

  private notifyListeningStart() {
    if (this.startNotified) return;
    this.startNotified = true;
    this.endNotified = false;
    this.callbacks.onListeningStart?.();
  }

  private notifyListeningEnd() {
    if (!this.startNotified || this.endNotified) return;
    this.endNotified = true;
    this.callbacks.onListeningEnd?.();
  }

  private emitFinal(raw: string) {
    const text = raw.trim();
    if (!text) return;
    const now = Date.now();
    if (text === this.lastEmittedFinal && now - this.lastEmittedFinalAt < 2000) return;
    this.lastEmittedFinal = text;
    this.lastEmittedFinalAt = now;
    this.callbacks.onFinalTranscript?.(text);
  }

  private clearPendingFinalize() {
    if (this.pendingFinalizeTimer !== null) {
      window.clearTimeout(this.pendingFinalizeTimer);
      this.pendingFinalizeTimer = null;
    }
  }

  private resetVad() {
    this.speechStartedAt = 0;
    this.lastSpeechAt = 0;
    this.speechAccumMs = 0;
    this.lastFrameAt = 0;
  }

  private finishUtteranceFromSilence() {
    if (!this.isListening) return;
    const fallback = this.lastInterimText.trim();
    this.lastInterimText = "";
    this.stopListening();
    if (fallback) {
      // recognition.stop() normally emits the final result; fall back to the
      // last interim transcript if the browser drops it.
      this.pendingFinalizeTimer = window.setTimeout(() => {
        this.pendingFinalizeTimer = null;
        this.emitFinal(fallback);
      }, FINALIZE_FALLBACK_MS);
    }
  }

  /**
   * Starts Web Audio API microphone frequency & volume analysis
   */
  private async startAudioAnalysis(): Promise<boolean> {
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        } 
      });

      this.mediaStream = stream;
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioCtx();
      this.audioContext = audioCtx;

      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.8;
      source.connect(analyser);
      this.analyser = analyser;

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      this.audioDataArray = dataArray;
      this.vizTimeData = new Float32Array(analyser.fftSize);

      const tickVisualizer = () => {
        if (!this.isListening || !this.analyser || !this.audioDataArray) return;

        const analyserNode = this.analyser;
        (analyserNode as any).getByteFrequencyData(this.audioDataArray);

        // End-of-speech detection from mic RMS: stops the turn after ~1.2s of
        // silence, once at least 220ms of actual speech was captured.
        const timeData = this.vizTimeData;
        if (timeData && analyserNode.getFloatTimeDomainData) {
          analyserNode.getFloatTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i++) sumSq += timeData[i] * timeData[i];
          const rms = Math.sqrt(sumSq / timeData.length);
          const now = performance.now();
          const dt = this.lastFrameAt > 0 ? Math.min(100, now - this.lastFrameAt) : 16;
          this.lastFrameAt = now;

          if (rms > SPEECH_RMS_THRESHOLD) {
            if (this.speechStartedAt === 0) this.speechStartedAt = now;
            this.lastSpeechAt = now;
            this.speechAccumMs += dt;
          } else if (
            this.speechStartedAt > 0 &&
            this.speechAccumMs >= SPEECH_MIN_MS &&
            now - this.lastSpeechAt >= SILENCE_ENDPOINT_MS
          ) {
            this.finishUtteranceFromSilence();
            return;
          }
        }

        // Compute normalized volume (0.0 to 1.0)
        let sum = 0;
        const count = Math.min(this.audioDataArray.length, 16);
        for (let i = 0; i < count; i++) {
          sum += this.audioDataArray[i];
        }
        const avg = sum / count;
        const normalizedVolume = Math.min(1.0, Math.max(0.05, avg / 128));

        // Sample 5 frequency bands for waveform bars
        const frequencies = [
          (this.audioDataArray[1] || 0) / 255,
          (this.audioDataArray[3] || 0) / 255,
          (this.audioDataArray[5] || 0) / 255,
          (this.audioDataArray[7] || 0) / 255,
          (this.audioDataArray[9] || 0) / 255,
        ];

        this.callbacks.onVolumeChange?.(normalizedVolume, frequencies);
        this.animationFrameId = requestAnimationFrame(tickVisualizer);
      };

      this.animationFrameId = requestAnimationFrame(tickVisualizer);
      return true;
    } catch (err: any) {
      console.warn("[OverseerVoiceEngine] MediaStream audio analysis notice:", err);
      this.callbacks.onError?.(
        err.name === "NotAllowedError"
          ? "Microphone permission denied. Please allow microphone access in your browser."
          : "Could not access microphone."
      );
      return false;
    }
  }

  private stopAudioAnalysis() {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }

    if (this.audioContext && this.audioContext.state !== "closed") {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }

    this.analyser = null;
    this.audioDataArray = null;
    this.vizTimeData = null;
  }

  /**
   * Starts Dictation mode (Speech to Text with live waveform visualization)
   */
  public startDictation() {
    this.mode = "dictate";
    this.stopSpeaking();
    this.startNotified = false;
    this.endNotified = true;
    this.lastInterimText = "";
    this.lastEmittedFinal = "";
    this.clearPendingFinalize();
    this.resetVad();
    this.isListening = true;

    // 1. MUST start SpeechRecognition synchronously in the click gesture handler
    if (this.recognition) {
      try {
        this.recognition.start();
      } catch (err: any) {
        console.warn("[OverseerVoiceEngine] Recognition start notice:", err);
      }
    } else {
      this.callbacks.onError?.("Speech recognition is not supported in this browser.");
      this.isListening = false;
      return;
    }

    this.notifyListeningStart();

    // 2. Start Web Audio visualizer in background (does not block user gesture)
    this.startAudioAnalysis().catch((err) => {
      console.warn("[OverseerVoiceEngine] Background audio visualizer notice:", err);
    });
  }

  /**
   * Starts Hands-Free Live Voice Conversation Mode
   */
  public startVoiceConversation() {
    this.mode = "voice_conversation";
    this.stopSpeaking();
    this.startNotified = false;
    this.endNotified = true;
    this.lastInterimText = "";
    this.lastEmittedFinal = "";
    this.clearPendingFinalize();
    this.resetVad();
    this.isListening = true;

    if (this.recognition) {
      try {
        this.recognition.start();
      } catch {}
    }

    this.notifyListeningStart();
    this.startAudioAnalysis().catch(() => {});
  }

  public stopListening() {
    this.isListening = false;
    this.clearPendingFinalize();
    this.resetVad();
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {}
    }
    this.stopAudioAnalysis();
    this.notifyListeningEnd();
  }

  /**
   * Retained for API compatibility. Client speech playback is Kokoro-ONNX only
   * via /api/overseer/speak + useAudioVisemeEngine (no browser speechSynthesis fallback).
   */
  public speak(_text: string, onEnd?: () => void) {
    this.isSpeaking = false;
    onEnd?.();
  }

  public stopSpeaking() {
    if (this.isSpeaking) {
      this.isSpeaking = false;
      this.callbacks.onSpeakingEnd?.();
    }
  }

  public getIsListening() {
    return this.isListening;
  }

  public getIsSpeaking() {
    return this.isSpeaking;
  }

  public getMode() {
    return this.mode;
  }
}

export default OverseerVoiceEngine;
