import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { VoiceFabric, type VoiceArtifact, type VoiceProfile } from "../core/voice/VoiceFabric";

/** Minimal 24 kHz mono PCM16 WAV carrying an audible tone. */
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

const kokoroProfile: VoiceProfile = {
  profileId: "profile_test_kokoro",
  name: "Test Kokoro profile",
  gender: "MALE",
  language: "en-US",
  pitch: 0,
  speed: 1,
  tone: "DRAMATIC",
  preferredEngine: "KOKORO",
};

function makeEngine(id: string, available: boolean, artifact?: VoiceArtifact): any {
  return {
    id,
    name: `${id} stub`,
    isProductionReady: true,
    isPrimaryRoutable: true,
    isEmergencyFallback: false,
    getCredentialState: () => (available ? "PRESENT" : "MISSING"),
    isAvailable: async () => available,
    lastHealthTargetUrl: `http://127.0.0.1:8200/health`,
    lastHealthError: available ? undefined : "connect ECONNREFUSED 127.0.0.1:8200",
    synthesize: async () => {
      if (!artifact) throw new Error(`${id} stub has no artifact`);
      return artifact;
    },
  };
}

function makeArtifact(localPath: string, provider: string): VoiceArtifact {
  return {
    artifactId: `art_${provider.toLowerCase()}`,
    localPath,
    audioUrl: localPath,
    format: "wav",
    success: true,
    qualityClass: "PRIMARY",
    provider,
    synthesisLatencyMs: 5,
    byteLength: fs.statSync(localPath).size,
    codec: "pcm_s16le",
    sampleRate: 24000,
    channels: 1,
    durationSeconds: 1,
    durationSource: "PHYSICAL_FFPROBE",
    isFallback: false,
    sha256: "0".repeat(64),
    producedAt: new Date().toISOString(),
  };
}

let outputDir: string;
let wavPath: string;

beforeEach(() => {
  outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "voice-substitution-"));
  wavPath = path.join(outputDir, "edge-narration.wav");
  fs.writeFileSync(wavPath, makeWav());
});

afterEach(() => {
  fs.rmSync(outputDir, { recursive: true, force: true });
});

describe("voice provider substitution", () => {
  it("uses a reachable real engine instead of silence when the primary is down", async () => {
    const fabric = new VoiceFabric();
    const engines = (fabric as any).engines as Map<string, any>;
    engines.set("KOKORO", makeEngine("KOKORO", false));
    engines.set("GEMINI", makeEngine("GEMINI", false));
    engines.set("EDGE", makeEngine("EDGE", true, makeArtifact(wavPath, "EDGE")));

    const artifact = await fabric.synthesize("Narration for a substituted engine.", kokoroProfile, {
      outputDir,
      allowFallback: true,
    });

    expect(artifact.provider).toBe("EDGE");
    expect(artifact.isFallback).toBe(true);
    expect(artifact.qualityClass).toBe("FALLBACK");
    expect(artifact.localPath).toBe(wavPath);
  });

  it("still fails closed when fallback is disabled", async () => {
    const fabric = new VoiceFabric();
    const engines = (fabric as any).engines as Map<string, any>;
    engines.set("KOKORO", makeEngine("KOKORO", false));
    engines.set("GEMINI", makeEngine("GEMINI", false));
    engines.set("EDGE", makeEngine("EDGE", true, makeArtifact(wavPath, "EDGE")));

    await expect(
      fabric.synthesize("Production path must not substitute.", kokoroProfile, {
        outputDir,
        allowFallback: false,
      }),
    ).rejects.toThrow(/LIVE_PROVIDER_REQUIRED/);
  });

  it("falls back to the silent engine only when no real engine is available", async () => {
    const fabric = new VoiceFabric();
    const engines = (fabric as any).engines as Map<string, any>;
    engines.set("KOKORO", makeEngine("KOKORO", false));
    engines.set("GEMINI", makeEngine("GEMINI", false));
    engines.set("EDGE", makeEngine("EDGE", false));

    const artifact = await fabric.synthesize("No engine anywhere.", kokoroProfile, {
      outputDir,
      allowFallback: true,
    });

    expect(artifact.provider).toBe("SILENT_WAV_FALLBACK");
    expect(artifact.qualityClass).toBe("DEGRADED_FALLBACK");
    expect(artifact.isFallback).toBe(true);
  });
});
