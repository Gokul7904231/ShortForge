import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";

import { VoiceFabric } from "../core/voice/VoiceFabric";
import { KOKORO_NARRATOR_VOICES } from "@/lib/kokoro-voices";

/** Minimal 24 kHz mono PCM16 WAV with a short audible tone. */
function makeWav(durationSeconds = 1.0, sampleRate = 24000): Buffer {
  const samples = Math.round(durationSeconds * sampleRate);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    data.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / sampleRate)), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

type Recorder = { paths: string[]; bodies: string[]; hitGoogle: boolean };

const rec: Recorder = { paths: [], bodies: [], hitGoogle: false };
let server: http.Server;
let baseUrl: string;
let failMode = false;
let outputDir: string;
const originalFetch = globalThis.fetch;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => {
      rec.paths.push(req.url || "");
      rec.bodies.push(Buffer.concat(chunks).toString("utf8"));
      if (req.url === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      if (req.url === "/synthesize" && !failMode) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            wav_b64: makeWav().toString("base64"),
            sampleRate: 24000,
            samples: 24000,
            voice: "af_heart",
            cacheKey: "probe",
          })
        );
        return;
      }
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "kokoro exploded" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  // Any call to a non-Kokoro host is a routing violation, not just slow.
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : String(input?.url ?? input);
    if (!url.startsWith(baseUrl)) {
      rec.hitGoogle = true;
      throw new Error(`[test] unexpected outbound fetch: ${url}`);
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "kokoro-voice-"));
});

afterAll(async () => {
  globalThis.fetch = originalFetch;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(outputDir, { recursive: true, force: true });
});

beforeEach(() => {
  failMode = false;
  rec.paths.length = 0;
  rec.bodies.length = 0;
  rec.hitGoogle = false;
  process.env.KOKORO_TTS_URL = baseUrl;
  delete process.env.GEMINI_API_KEY;
});

afterEach(() => {
  delete process.env.KOKORO_TTS_URL;
  delete process.env.GEMINI_API_KEY;
});

describe("Kokoro TTS wiring", () => {
  it("default profiles prefer KOKORO only while KOKORO_TTS_URL is set", () => {
    const withKokoro = new VoiceFabric();
    expect(withKokoro.getProfile("profile_narrator_dramatic").preferredEngine).toBe("KOKORO");
    expect(withKokoro.getProfile("profile_curious_educator").preferredEngine).toBe("KOKORO");

    delete process.env.KOKORO_TTS_URL;
    const withoutKokoro = new VoiceFabric();
    expect(withoutKokoro.getProfile("profile_narrator_dramatic").preferredEngine).toBe("GEMINI");
  });

  it("synthesizes through the local Kokoro service and publishes a probed PRIMARY WAV", async () => {
    const fabric = new VoiceFabric();
    const artifact = await fabric.synthesize("Kokoro narration probe", undefined, outputDir);

    expect(rec.paths).toContain("/synthesize");
    expect(JSON.parse(rec.bodies[rec.paths.indexOf("/synthesize")]).text).toBe("Kokoro narration probe");

    expect(artifact.provider).toBe("KOKORO");
    expect(artifact.success).toBe(true);
    expect(artifact.qualityClass).toBe("PRIMARY");
    expect(artifact.isFallback).toBe(false);
    expect(artifact.codec).toBe("pcm_s16le");
    expect(artifact.sampleRate).toBe(24000);
    expect(artifact.channels).toBe(1);
    expect(artifact.durationSeconds).toBeGreaterThan(0.9);
    expect(artifact.durationSeconds).toBeLessThan(1.1);
    expect(artifact.durationSource).toBe("PHYSICAL_FFPROBE");

    const onDisk = fs.readFileSync(artifact.localPath);
    expect(onDisk.length).toBe(artifact.byteLength);
    expect(crypto.createHash("sha256").update(onDisk).digest("hex")).toBe(artifact.sha256);
    expect(rec.hitGoogle).toBe(false);
  });

  it("never falls back to Gemini when Kokoro fails (fail-closed)", async () => {
    process.env.GEMINI_API_KEY = "valid_length_key_for_testing_12345";
    failMode = true;

    const fabric = new VoiceFabric();
    await expect(
      fabric.synthesize("This must not be silently voiced", undefined, { outputDir, allowFallback: false })
    ).rejects.toThrow(/KOKORO_TTS/);
    expect(rec.hitGoogle).toBe(false);
  });

  it("is unavailable, not silently silent, when KOKORO_TTS_URL is missing", async () => {
    delete process.env.KOKORO_TTS_URL;
    const fabric = new VoiceFabric();
    const engine = (fabric as any).engines.get("KOKORO");
    expect(engine).toBeDefined();
    expect(engine.getCredentialState()).toBe("MISSING");
    await expect(engine.isAvailable()).resolves.toBe(false);
    await expect(engine.synthesize("no url", fabric.getProfile("profile_narrator_dramatic"))).rejects.toThrow(
      /KOKORO_TTS_URL/
    );
  });

  it("throws VOICE_SERVICE_UNREACHABLE (not credentials not configured) when KOKORO_TTS_URL is set but unreachable", async () => {
    process.env.KOKORO_TTS_URL = "http://127.0.0.1:18999";
    const fabric = new VoiceFabric();
    await expect(
      fabric.synthesize("unreachable kokoro", undefined, { outputDir, allowFallback: false }),
    ).rejects.toMatchObject({
      name: "VoiceServiceError",
      category: "VOICE_SERVICE_UNREACHABLE",
      targetUrl: "http://127.0.0.1:18999/health",
      message: expect.stringContaining("LIVE_PROVIDER_REQUIRED"),
    });
  });

  it("throws VOICE_SYNTH_FAILED with targetUrl and httpStatus when Kokoro /synthesize returns 500", async () => {
    failMode = true;
    const fabric = new VoiceFabric();
    await expect(
      fabric.synthesize("synth 500", undefined, { outputDir, allowFallback: false }),
    ).rejects.toMatchObject({
      name: "VoiceServiceError",
      category: "VOICE_SYNTH_FAILED",
      targetUrl: `${baseUrl}/synthesize`,
      httpStatus: 500,
    });
  });

  it("throws VOICE_ENGINE_UNCONFIGURED when explicit KOKORO profile is used without KOKORO_TTS_URL", async () => {
    delete process.env.KOKORO_TTS_URL;
    const fabric = new VoiceFabric();
    await expect(
      fabric.synthesize(
        "no kokoro url",
        {
          profileId: "kokoro_only",
          name: "Kokoro Only",
          gender: "MALE",
          language: "en-US",
          pitch: 0,
          speed: 1,
          tone: "NEUTRAL",
          preferredEngine: "KOKORO",
        },
        { outputDir, allowFallback: false },
      ),
    ).rejects.toMatchObject({
      name: "VoiceServiceError",
      category: "VOICE_ENGINE_UNCONFIGURED",
      message: expect.stringContaining("LIVE_PROVIDER_REQUIRED"),
    });
  });

  it("narrates only with the selected Kokoro narrator voices", async () => {
    const cases = [
      { gender: "FEMALE", tone: "DRAMATIC", expected: "af_heart" },
      { gender: "FEMALE", tone: "CURIOUS", expected: "af_bella" },
      { gender: "FEMALE", tone: "CALM", expected: "bf_emma" },
      { gender: "MALE", tone: "DRAMATIC", expected: "am_michael" },
      { gender: "MALE", tone: "AUTHORITATIVE", expected: "bm_fable" },
    ] as const;

    const fabric = new VoiceFabric();
    const used: string[] = [];

    for (const [index, spec] of cases.entries()) {
      rec.paths.length = 0;
      rec.bodies.length = 0;
      const artifact = await fabric.synthesize(
        `Narrator voice probe ${index}`,
        {
          profileId: `narrator_probe_${index}`,
          name: "Narrator Probe",
          gender: spec.gender,
          language: "en-US",
          pitch: 0,
          speed: 1,
          tone: spec.tone,
          preferredEngine: "KOKORO",
        },
        outputDir,
      );
      expect(artifact.provider).toBe("KOKORO");

      const synthIndex = rec.paths.indexOf("/synthesize");
      expect(synthIndex).toBeGreaterThanOrEqual(0);
      const body = JSON.parse(rec.bodies[synthIndex]);
      used.push(body.voice);
      expect(body.voice).toBe(spec.expected);
    }

    expect(new Set(used).size).toBe(KOKORO_NARRATOR_VOICES.length);
    for (const voice of used) {
      expect(KOKORO_NARRATOR_VOICES).toContain(voice);
    }
  });

  it("keeps the default narrator and educator profiles inside the selected voices", async () => {
    const fabric = new VoiceFabric();
    for (const profileId of ["profile_narrator_dramatic", "profile_curious_educator"] as const) {
      rec.paths.length = 0;
      rec.bodies.length = 0;
      await fabric.synthesize(`Default profile probe ${profileId}`, profileId, outputDir);
      const synthIndex = rec.paths.indexOf("/synthesize");
      expect(synthIndex).toBeGreaterThanOrEqual(0);
      const body = JSON.parse(rec.bodies[synthIndex]);
      expect(KOKORO_NARRATOR_VOICES).toContain(body.voice);
    }
  });
});
