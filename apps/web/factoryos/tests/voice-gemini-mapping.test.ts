import { describe, it, expect, vi, afterEach } from "vitest";
import { VoiceFabric } from "../core/voice/VoiceFabric";

describe("VoiceFabric Gemini TTS voice name mapping", () => {
  const origKey = process.env.GEMINI_API_KEY;
  const origFetch = globalThis.fetch;

  afterEach(() => {
    process.env.GEMINI_API_KEY = origKey;
    globalThis.fetch = origFetch;
  });

  it("maps human-readable profile names like 'Deep Dramatic Narrator' to a valid Gemini prebuilt voiceName", async () => {
    process.env.GEMINI_API_KEY = "AIzaSyTestKeyForUnitTest1234567890";
    let sentVoiceName: string | undefined;

    globalThis.fetch = vi.fn().mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      sentVoiceName = body?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName;
      // 1-second silent PCM payload (base64)
      const pcm = Buffer.alloc(4800).toString("base64");
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm } }],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as any;

    const fabric = new VoiceFabric();
    await fabric.synthesize("Hello neutron stars", "profile_narrator_dramatic");

    expect(sentVoiceName).toBeDefined();
    expect(sentVoiceName).not.toBe("Deep Dramatic Narrator");
    expect(["Puck", "Charon", "Kore", "Fenrir", "Aoede", "Zephyr", "Leda", "Orus"]).toContain(sentVoiceName);
  });
});
