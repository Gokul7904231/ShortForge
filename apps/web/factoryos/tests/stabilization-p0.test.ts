import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { ContentAddressedStore } from "../core/compute/cas/ContentAddressedStore";
import { RemoteRenderStateMachine } from "../core/rendering/RemoteRenderStateMachine";
import { ComputeGateway } from "../core/compute/gateway/ComputeGateway";
import { VoiceFabric, VoiceSynthesisFailedError } from "../core/voice/VoiceFabric";
import { TemporalCompiler, PacingOverflowError } from "../../lib/templates/temporal/TemporalCompiler";
import { DependencyUnavailableError, UserRepository } from "../../lib/auth/user-repository";
import { getAdminByUid } from "../../lib/auth/firebase-admin";
import { RenderArtifactVerifier } from "../core/fabric/verification/RenderArtifactVerifier";
import { ContextCompiler } from "../core/intelligence/context/ContextCompiler";
import { MissingEvidenceError, TemplateProductionPipeline } from "../core/templates/TemplateProductionPipeline";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

describe("ShortForge P0 Stabilization Invariants", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-stab-"));
  });

  afterEach(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("ContentAddressedStore rejects 0-byte files and empty SHA-256 digests", async () => {
    const cas = ContentAddressedStore.resetInstanceForTesting(tmpDir);
    const emptyFile = path.join(tmpDir, "empty.mp4");
    fs.writeFileSync(emptyFile, Buffer.alloc(0));

    await expect(cas.putFile(emptyFile, "render_output", "video/mp4")).rejects.toThrow(/empty 0-byte/i);

    const check = await cas.verifyArtifactIntegrity({
      artifactId: "art_empty",
      role: "render_output",
      sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      byteLength: 0,
      mimeType: "video/mp4",
      uri: emptyFile,
    });
    expect(check.valid).toBe(false);
  });

  it("RemoteRenderStateMachine enforces strict attemptId === activeAttempt", () => {
    const sm = RemoteRenderStateMachine.getInstance();
    const jobId = `job_sm_${Date.now()}`;
    sm.registerJob({ jobId, attemptId: 2 });

    expect(sm.handleCallback(jobId, undefined, { status: "completed" }).accepted).toBe(false);
    expect(sm.handleCallback(jobId, 1, { status: "completed" }).accepted).toBe(false);
    expect(sm.handleCallback(jobId, 3, { status: "completed" }).accepted).toBe(false);

    const ok = sm.handleCallback(jobId, 2, { status: "completed", videoUrl: "https://cas.example/v.mp4" });
    expect(ok.accepted).toBe(true);
    expect(ok.idempotent).toBe(false);

    const replay = sm.handleCallback(jobId, 2, { status: "completed", videoUrl: "https://cas.example/v.mp4" });
    expect(replay.accepted).toBe(true);
    expect(replay.idempotent).toBe(true);
  });

  it("ComputeGateway registers only LOCAL and INSTABOX providers (no dead cloud adapters)", () => {
    const gw = ComputeGateway.resetInstanceForTesting();
    const types = new Set(gw.getRouter().getAllProviders().map((p) => p.type));
    expect(types.has("LOCAL")).toBe(true);
    expect(types.has("INSTABOX")).toBe(true);
    expect(types.has("KAGGLE" as any)).toBe(false);
    expect(types.has("LIGHTNING" as any)).toBe(false);
    expect(types.has("PERSISTENT_WORKER" as any)).toBe(false);
    expect(types.has("NOTEBOOK" as any)).toBe(false);
    expect(types.has("SANDBOX" as any)).toBe(false);
  });

  it("VoiceFabric refuses silent fallback unless explicitly opted in for non-prod testing", async () => {
    const vf = new VoiceFabric();
    // Force primary engine unavailable by using an unconfigured engine
    await expect(
      vf.synthesize("Hello world", {
        profileId: "test",
        name: "Test",
        gender: "NEUTRAL",
        language: "en-US",
        pitch: 0,
        speed: 1,
        tone: "CALM",
        preferredEngine: "ELEVENLABS",
      }, { outputDir: tmpDir }),
    ).rejects.toThrow(/LIVE_PROVIDER_REQUIRED|Silent\/degraded audio fallback is disabled/);
  });

  it("TemporalCompiler.compileAudioFirstLedger derives durations from measured audio and throws on ceiling overflow", () => {
    const compiled = TemporalCompiler.compileAudioFirstLedger([
      { beatId: "hook", phase: "HOOK", measuredAudioMs: 2100 },
      { beatId: "q1", phase: "QUESTION", measuredAudioMs: 3200 },
      { beatId: "cd1", phase: "COUNTDOWN", measuredAudioMs: 0 },
      { beatId: "rev1", phase: "REVEAL", measuredAudioMs: 1800 },
      { beatId: "outro", phase: "OUTRO", measuredAudioMs: 2000 },
    ]);

    expect(compiled.scenes[0].durationMs).toBe(2350);
    expect(compiled.scenes[1].durationMs).toBe(3350);
    expect(compiled.scenes[2].durationMs).toBe(5000);
    expect(compiled.scenes[2].startMs).toBe(5700);
    expect(compiled.scenes[3].durationMs).toBe(2050);
    expect(compiled.scenes[4].durationMs).toBe(2500);
    expect(compiled.totalMs).toBe(15250);

    expect(() =>
      TemporalCompiler.compileAudioFirstLedger(
        [{ beatId: "hook", phase: "HOOK", measuredAudioMs: 2100 }],
        30,
        1000,
      ),
    ).toThrow(PacingOverflowError);
  });

  it("UserRepository and getAdminByUid fail closed with 503 DependencyUnavailableError in production when Firestore is unavailable", async () => {
    const prevEnv = process.env.NODE_ENV;
    (process.env as any).NODE_ENV = "production";
    try {
      await expect(UserRepository.findById("user_123")).rejects.toThrow(DependencyUnavailableError);
      await expect(UserRepository.findByNormalizedEmail("a@b.com")).rejects.toThrow(DependencyUnavailableError);
      await expect(getAdminByUid("user_123", "a@b.com")).rejects.toThrow(DependencyUnavailableError);
    } finally {
      (process.env as any).NODE_ENV = prevEnv;
    }
  });

  it("ComputeGateway permanently excludes box9 from InstaBox node pool", () => {
    const gw = ComputeGateway.resetInstanceForTesting();
    const instabox = gw.getRouter().getAllProviders().find((p) => p.type === "INSTABOX") as any;
    expect(instabox).toBeDefined();
    if (typeof instabox.isNodeAllowed === "function") {
      expect(instabox.isNodeAllowed("instabox-box9")).toBe(false);
      expect(instabox.isNodeAllowed("box9")).toBe(false);
      expect(instabox.isNodeAllowed("instabox-box2")).toBe(true);
    }
  });

  it("ContextCompiler bounds fully serialized ContextCapsule within maxTokens and redacts nested secrets", () => {
    const compiler = new ContextCompiler();
    const bigEvidence = Array.from({ length: 20 }, (_, i) => ({
      id: `ev_${i}`,
      sourceType: "KNOWLEDGE" as const,
      sourceId: `doc_${i}`,
      titleOrPath: `docs/file_${i}.md`,
      snippet: "x".repeat(400) + ` ghp_1234567890abcdef1234567890`,
      relevance: 0.9,
      authority: "PRIMARY" as const,
      freshness: "CURRENT" as const,
      epistemicStatus: "VERIFIED" as const,
      verification: "verified" as const,
      metadata: { nested: { secret: "gsk_abcdefghijklmnopqrstuvwxyz123456" } },
    }));

    const capsule = compiler.compile({
      taskId: "task_ctx_bound",
      query: "Explain render pipeline",
      evidenceItems: bigEvidence,
      currentState: { token: "AIzaSyAbcdefghijklmnopqrstuvwxyz12345", extra: "y".repeat(6000) },
      budgetPolicy: { maxTokens: 2500, compactSummaries: true },
    });

    const serialized = JSON.stringify(capsule);
    expect(Math.ceil(serialized.length / 4)).toBeLessThanOrEqual(2500);
    expect(serialized).not.toContain("ghp_1234567890");
    expect(serialized).not.toContain("gsk_abcdefghijklmnopqrstuvwxyz");
    expect(serialized).not.toContain("AIzaSyAbcdefghijklmnopqrstuvwxyz");
  });

  it("TemplateProductionPipeline.assertEvidenceProvenance throws MissingEvidenceError when Facts/History claims lack provenance", () => {
    expect(() =>
      TemplateProductionPipeline.assertEvidenceProvenance("FACTS", [
        {
          beatId: "fact_1",
          type: "FACT",
          narration: "This material is 10 times denser than lithium in 2024.",
          visualIntent: "SHOW_STAT",
          shotRecipeId: "BIG_NUMBER",
        },
      ]),
    ).toThrow(MissingEvidenceError);

    expect(() =>
      TemplateProductionPipeline.assertEvidenceProvenance("FACTS", [
        {
          beatId: "fact_1",
          type: "FACT",
          narration: "This material has a density of 5.34 g/cm3.",
          visualIntent: "SHOW_STAT",
          shotRecipeId: "BIG_NUMBER",
          provenance: { sourceText: "NIST Chemistry WebBook", sourceUrl: "https://webbook.nist.gov" },
        },
      ]),
    ).not.toThrow();
  });

  it("RenderArtifactVerifier rejects 1-byte tampered MP4, empty/synthetic SHA, silent audio, and truncated ending", async () => {
    const verifier = new RenderArtifactVerifier();
    const cas = ContentAddressedStore.resetInstanceForTesting(tmpDir);

    // Build a valid 2s 1080x1920 30fps MP4 with audible 440Hz tone
    const validMp4 = path.join(tmpDir, "valid.mp4");
    await execFileAsync("ffmpeg", [
      "-y",
      "-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=30:duration=2",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-c:a", "aac", "-ac", "2", "-ar", "48000",
      "-af", "volume=-10dB",
      "-movflags", "+faststart",
      validMp4,
    ]);

    const ref = await cas.putFile(validMp4, "render_output", "video/mp4");

    // 1. Tamper 1 byte -> must reject
    const tamperedMp4 = path.join(tmpDir, "tampered.mp4");
    const buf = fs.readFileSync(validMp4);
    buf[Math.floor(buf.length / 2)] ^= 0xff;
    fs.writeFileSync(tamperedMp4, buf);
    const tamperedRes = await verifier.verify({
      artifact: { ...ref, uri: tamperedMp4, byteLength: buf.length },
      expected: { width: 1080, height: 1920, fps: 30, videoCodec: "h264", audioCodec: "aac", requireAudio: true },
      approvedRoots: [tmpDir],
    });
    expect(tamperedRes.status).toBe("FAIL");

    // 2. Empty/synthetic SHA -> must reject
    const emptyShaRes = await verifier.verify({
      artifact: { ...ref, sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" },
      expected: { width: 1080, height: 1920, fps: 30, videoCodec: "h264", audioCodec: "aac", requireAudio: true },
      approvedRoots: [tmpDir],
    });
    expect(emptyShaRes.status).toBe("FAIL");

    // 3. Truncated ending (expectedLastSpokenWordEndMs=1900 on 2000ms video -> < 1900 + 400) -> must reject
    const truncRes = await verifier.verify({
      artifact: ref,
      expected: {
        width: 1080, height: 1920, fps: 30, videoCodec: "h264", audioCodec: "aac", requireAudio: true,
        expectedLastSpokenWordEndMs: 1900,
      },
      approvedRoots: [tmpDir],
    });
    expect(truncRes.status).toBe("FAIL");

    // 4. Silent audio stem -> must reject
    const silentWav = path.join(tmpDir, "silent.wav");
    await execFileAsync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=2", silentWav,
    ]);
    const silentRes = await verifier.verify({
      artifact: ref,
      expected: { width: 1080, height: 1920, fps: 30, videoCodec: "h264", audioCodec: "aac", requireAudio: true },
      approvedRoots: [tmpDir],
      narrationStemPath: silentWav,
    });
    expect(silentRes.status).toBe("FAIL");
  });
});
