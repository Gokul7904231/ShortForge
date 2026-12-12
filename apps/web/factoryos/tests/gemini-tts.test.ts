import { describe, it, expect, vi } from "vitest";
import { GeminiTTSProvider } from "../core/voice/GeminiTTSProvider";

describe("FactoryOS â€” Gemini 3.1 Flash TTS Live Voice Suite", () => {
  it("01: Configures Gemini 3.1 Flash TTS as the preferred model", () => {
    expect(GeminiTTSProvider.PREFERRED_MODEL).toBe("gemini-3.1-flash-tts-preview");
  });

  it("02: Provides official Gemini steerable voice personalities", () => {
    const voices = GeminiTTSProvider.getAvailableVoices();
    expect(voices.length).toBeGreaterThanOrEqual(5);
    expect(voices.map(v => v.id)).toContain("Puck");
    expect(voices.map(v => v.id)).toContain("Charon");
    expect(voices.map(v => v.id)).toContain("Aoede");
  });

  it("03: Truthfully reports VOICE_GENERATION_UNAVAILABLE when API key is unconfigured", async () => {
    const provider = new GeminiTTSProvider("", "https://generativelanguage.googleapis.com");
    await expect(
      provider.synthesizeSpeech({ transcript: "Testing live audio generation." })
    ).rejects.toThrow("VOICE_GENERATION_UNAVAILABLE");
  });

  it("04: The timeout is configurable because a 60s narration takes ~20s to render", async () => {
    const original = process.env.GEMINI_TTS_TIMEOUT_MS;
    process.env.GEMINI_TTS_TIMEOUT_MS = "30";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input: any, init?: any) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const abort = new Error("aborted");
            abort.name = "AbortError";
            reject(abort);
          });
        }),
    );
    const provider = new GeminiTTSProvider("test_key_value", "https://example.invalid");
    try {
      await expect(
        provider.synthesizeSpeech({ transcript: "Hanging provider." })
      ).rejects.toThrow("VOICE_PROVIDER_TIMEOUT");
    } finally {
      fetchSpy.mockRestore();
      if (original === undefined) delete process.env.GEMINI_TTS_TIMEOUT_MS;
      else process.env.GEMINI_TTS_TIMEOUT_MS = original;
    }
  });
});

