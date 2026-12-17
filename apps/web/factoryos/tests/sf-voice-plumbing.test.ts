import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { NextRequest } from "next/server";
import { POST as dispatchPost } from "@/app/api/rendering/instabox/dispatch/route";
import { POST as claimPost } from "@/app/api/rendering/instabox/claim/route";
import { InstaBoxFleetRegistry } from "../core/compute/instabox/InstaBoxFleetRegistry";
import { ControlPlaneCircuitBreaker } from "../core/compute/instabox/ControlPlaneCircuitBreaker";
import { ComputeGateway } from "../core/compute/gateway/ComputeGateway";
import { KOKORO_NARRATOR_VOICES } from "@/lib/kokoro-voices";

describe("SF-VOICE-001 V2: Voice Registry & Control-Plane Plumbing", () => {
  const originalEnv = { ...process.env };
  const ADMIN_SECRET = "voice-plumbing-admin-secret-2026";
  const BOX2_SECRET = "voice-plumbing-box2-secret-2026";
  let registry: InstaBoxFleetRegistry;

  beforeEach(() => {
    process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET = ADMIN_SECRET;
    process.env.INSTABOX_WORKER_SECRET_BOX2 = BOX2_SECRET;
    registry = InstaBoxFleetRegistry.resetInstanceForTesting();
    ControlPlaneCircuitBreaker.resetInstanceForTesting();
    ComputeGateway.resetInstanceForTesting();

    registry.recordHeartbeat({
      workerId: "instabox-box2",
      nodeId: "box2",
      version: "1.0.0",
      status: "HEALTHY",
      metrics: {
        cpuCores: 4,
        cpuUsagePercent: 10,
        memoryTotalMb: 8192,
        memoryAvailableMb: 6144,
        diskTotalMb: 20480,
        diskAvailableMb: 16384,
        loadAverage1m: 0.2,
        operatingSystem: "Linux 6.8.0",
        activeJobs: 0,
      },
    });
  });

  afterEach(() => {
    InstaBoxFleetRegistry.resetInstanceForTesting();
    ControlPlaneCircuitBreaker.resetInstanceForTesting();
    ComputeGateway.resetInstanceForTesting();
    process.env = { ...originalEnv };
  });

  it("threads voiceId='af_bella' through POST /dispatch -> manifest.voiceId -> POST /claim", async () => {
    const dispatchReq = new NextRequest("http://localhost:3000/api/rendering/instabox/dispatch", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ADMIN_SECRET}`,
      },
      body: JSON.stringify({
        jobId: "voice-plumbing-job-1",
        targetNodeId: "box2",
        topic: "Voice plumbing test",
        duration: 1,
        voiceId: "af_bella",
      }),
    });

    const dispatchPromise = dispatchPost(dispatchReq);

    let claimJson: any = null;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const claimReq = new NextRequest("http://localhost:3000/api/rendering/instabox/claim", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${BOX2_SECRET}`,
        },
        body: JSON.stringify({ workerId: "instabox-box2" }),
      });
      const claimRes = await claimPost(claimReq);
      claimJson = await claimRes.json();
      if (claimJson.claimed) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    expect(claimJson).toBeTruthy();
    expect(claimJson.claimed).toBe(true);
    expect(claimJson.jobId).toBe("voice-plumbing-job-1");
    expect(claimJson.manifest?.voiceId).toBe("af_bella");

    // Settle the active lease so dispatchPromise resolves cleanly without waiting for timeout
    registry.failActiveJob(
      "instabox-box2",
      claimJson.executionToken,
      "Test cleanup after verifying claim manifest.voiceId",
      1,
    );
    const dispatchRes = await dispatchPromise;
    expect([500, 502]).toContain(dispatchRes.status);
  });

  it("accepts every selected Kokoro narrator voice and threads it into manifest.voiceId", async () => {
    const acceptedVoices = ["am_michael", "bf_emma", "bm_fable"];

    for (const [index, voiceId] of acceptedVoices.entries()) {
      const jobId = `voice-plumbing-selected-${index}`;
      const dispatchReq = new NextRequest(
        "http://localhost:3000/api/rendering/instabox/dispatch",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${ADMIN_SECRET}`,
          },
          body: JSON.stringify({
            jobId,
            targetNodeId: "box2",
            topic: "Selected narrator voice test",
            duration: 1,
            voiceId,
          }),
        },
      );

      const dispatchPromise = dispatchPost(dispatchReq);

      let claimJson: any = null;
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const claimReq = new NextRequest("http://localhost:3000/api/rendering/instabox/claim", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${BOX2_SECRET}`,
          },
          body: JSON.stringify({ workerId: "instabox-box2" }),
        });
        const claimRes = await claimPost(claimReq);
        claimJson = await claimRes.json();
        if (claimJson.claimed) break;
        await new Promise((r) => setTimeout(r, 25));
      }

      expect(claimJson?.claimed).toBe(true);
      expect(claimJson?.manifest?.voiceId).toBe(voiceId);

      registry.failActiveJob(
        "instabox-box2",
        claimJson.executionToken,
        "Test cleanup after verifying a selected narrator voice",
        1,
      );
      const dispatchRes = await dispatchPromise;
      expect([500, 502]).toContain(dispatchRes.status);
    }
  });

  it("fails closed when dispatching voiceId='does_not_exist'", async () => {
    const dispatchReq = new NextRequest("http://localhost:3000/api/rendering/instabox/dispatch", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ADMIN_SECRET}`,
      },
      body: JSON.stringify({
        jobId: "voice-plumbing-invalid-1",
        targetNodeId: "box2",
        topic: "Invalid voice test",
        duration: 1,
        voiceId: "does_not_exist",
      }),
    });

    const res = await dispatchPost(dispatchReq);
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(json.error).toContain("does_not_exist");
  });

  it("python voice_registry.resolve supports af_bella/default and fails closed on 'does_not_exist'", () => {
    const repoRoot = path.resolve(process.cwd(), "..", "..");
    const script = [
      "import json, sys",
      "sys.path.insert(0, 'services/rendering-engine')",
      "from core.voice_registry import DEFAULT_VOICE, VOICES, UnknownVoiceError, resolve",
      "expected = json.loads(sys.argv[1])",
      "assert sorted(VOICES) == sorted(expected), (sorted(VOICES), sorted(expected))",
      "for vid in expected:",
      "    entry = resolve(vid)",
      "    assert entry['id'] == vid and entry['license'] == 'Apache-2.0' and entry['enabled'] is True",
      "assert DEFAULT_VOICE == 'af_heart'",
      "assert resolve(None)['id'] == 'af_heart'",
      "try:",
      "    resolve('does_not_exist')",
      "    raise AssertionError('Expected UnknownVoiceError')",
      "except UnknownVoiceError:",
      "    pass",
      "print(json.dumps({'ok': True}))",
    ].join("\n");

    const stdout = execFileSync(
      "python",
      ["-c", script, JSON.stringify(KOKORO_NARRATOR_VOICES)],
      {
        cwd: repoRoot,
        encoding: "utf-8",
      },
    );
    expect(JSON.parse(stdout.trim())).toEqual({ ok: true });
  });
});
