import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const {
  downloadToFileMock,
  auditMediaArtifactMock,
  processDeliveryMock,
  enqueueMock,
  saveJobManifestMock,
} = vi.hoisted(() => ({
  downloadToFileMock: vi.fn(),
  auditMediaArtifactMock: vi.fn(),
  processDeliveryMock: vi.fn(),
  enqueueMock: vi.fn(),
  saveJobManifestMock: vi.fn(async () => undefined),
}));

vi.mock("../core/compute/cas/S3CasDriver", () => ({
  S3CasDriver: class {
    downloadToFile = downloadToFileMock;
  },
}));

vi.mock("../core/verification/VerificationEngine", () => ({
  VerificationEngine: {
    auditMediaArtifact: auditMediaArtifactMock,
  },
}));

vi.mock("../core/adapters/DriveDeliveryAdapter", () => ({
  DriveDeliveryAdapter: class {
    enqueue = enqueueMock;
    processDelivery = processDeliveryMock;
  },
}));

vi.mock("../../lib/jobs-history", () => ({
  saveJobManifest: saveJobManifestMock,
  readJobManifest: vi.fn(async () => null),
}));

import { ArtifactResolver } from "../core/rendering/ArtifactResolver";
import { OverseerControlPlane } from "../core/overseer/OverseerControlPlane";

describe("ArtifactResolver s3:// & cas:// resolution + F07 fail-closed", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-resolver-"));
    downloadToFileMock.mockReset();
    auditMediaArtifactMock.mockReset();
    processDeliveryMock.mockReset();
    enqueueMock.mockReset();
    saveJobManifestMock.mockClear();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("resolves s3:// and cas:// URIs via S3CasDriver to a temp file and cleans it up", async () => {
    const payloadBytes = Buffer.from("fake-mp4-bytes-for-s3-cas-test");
    const expectedSha = crypto.createHash("sha256").update(payloadBytes).digest("hex");

    downloadToFileMock.mockImplementation(async (_uri: string, dest: string) => {
      fs.writeFileSync(dest, payloadBytes);
      return { sha256: expectedSha, byteLength: payloadBytes.length };
    });

    const resolver = new ArtifactResolver(tmpDir);
    const resolved = await resolver.resolve({
      jobId: "job_s3_1",
      sha256: expectedSha,
      location: { kind: "LOCAL", path: `s3://botkeep-storage/cas/ab/${expectedSha}.mp4` },
    });

    expect(downloadToFileMock).toHaveBeenCalledWith(
      `s3://botkeep-storage/cas/ab/${expectedSha}.mp4`,
      expect.stringContaining(tmpDir),
    );
    expect(resolved.isTempDownload).toBe(true);
    expect(resolved.verifiedSha256).toBe(expectedSha);
    expect(resolved.byteLength).toBe(payloadBytes.length);
    expect(fs.existsSync(resolved.localPath)).toBe(true);

    await resolved.cleanup?.();
    expect(fs.existsSync(resolved.localPath)).toBe(false);

    // Also test cas:// scheme normalization
    const resolvedCas = await resolver.resolve({
      jobId: "job_cas_1",
      sha256: expectedSha,
      location: { kind: "OBJECT_STORAGE", uri: `cas://cas/ab/${expectedSha}.mp4` } as any,
    });
    expect(downloadToFileMock).toHaveBeenLastCalledWith(
      expect.stringMatching(/^s3:\/\/[^/]+\/cas\/ab\//),
      expect.stringContaining(tmpDir),
    );
    await resolvedCas.cleanup?.();
  });

  it("fails closed on F07 with ARTIFACT_VERIFICATION_REJECTED when forensic verification rejects", async () => {
    auditMediaArtifactMock.mockResolvedValueOnce({
      verified: false,
      failures: ["Invalid MP4 container structure"],
      measurements: { fileExists: false },
    });

    const createCaseMock = vi.fn().mockResolvedValue({ caseId: "case_test_1" });
    const missionManager = {
      getMission: vi.fn().mockResolvedValue({
        scope: {
          jobId: "job_f07_reject",
          userId: "user_1",
          videoUrl: "s3://botkeep-storage/cas/ab/abc.mp4",
          artifact: {
            jobId: "job_f07_reject",
            sha256: "abc",
            location: { kind: "LOCAL", path: "s3://botkeep-storage/cas/ab/abc.mp4" },
          },
        },
      }),
      updateProgress: vi.fn(),
    } as any;
    const eventBus = { publish: vi.fn().mockResolvedValue(undefined), subscribe: vi.fn() } as any;
    const worldState = { updateFloorStatus: vi.fn(), registerWorker: vi.fn() } as any;

    const overseer = new OverseerControlPlane(
      { createCase: createCaseMock } as any,
      null as any,
      null as any,
      null as any,
      eventBus,
      worldState,
      undefined,
      undefined,
      missionManager,
    ) as any;

    const executors = overseer.getTaskExecutorsForFloors("mis_f07_reject", "run_f07_reject");
    await expect(
      executors.FLOOR_VERIFICATION({
        taskId: "task_f07_verification",
        dependencyOutputs: {},
        payload: {},
      }),
    ).rejects.toThrow(/ARTIFACT_VERIFICATION_REJECTED/);

    expect(createCaseMock).toHaveBeenCalledTimes(1);
    expect(processDeliveryMock).not.toHaveBeenCalled();
  });

  it("resolves s3:// to local temp file for DriveDeliveryAdapter and cleans up temp file", async () => {
    const payloadBytes = Buffer.from("verified-mp4-bytes");
    const expectedSha = crypto.createHash("sha256").update(payloadBytes).digest("hex");

    auditMediaArtifactMock.mockResolvedValueOnce({
      verified: true,
      failures: [],
      measurements: { fileExists: true, videoDuration: 45 },
    });

    downloadToFileMock.mockImplementation(async (_uri: string, dest: string) => {
      fs.writeFileSync(dest, payloadBytes);
      return { sha256: expectedSha, byteLength: payloadBytes.length };
    });

    let deliveredFilePath = "";
    processDeliveryMock.mockImplementation(async (jobShim: any) => {
      deliveredFilePath = jobShim.videoArtifact.filePath;
      expect(fs.existsSync(deliveredFilePath)).toBe(true);
      return {
        deliveryMethod: "CLOUDINARY",
        verified: true,
        storageUrl: "https://res.cloudinary.com/demo/video/upload/v1/short.mp4",
        driveFileId: "drv_live_123",
      };
    });

    const missionManager = {
      getMission: vi.fn().mockResolvedValue({
        scope: {
          jobId: "job_f07_deliver",
          userId: "system_internal_service",
          topic: "Deep Sea Quiz",
          videoUrl: `s3://botkeep-storage/cas/ab/${expectedSha}.mp4`,
          artifact: {
            jobId: "job_f07_deliver",
            sha256: expectedSha,
            location: { kind: "LOCAL", path: `s3://botkeep-storage/cas/ab/${expectedSha}.mp4` },
          },
        },
      }),
      updateProgress: vi.fn(),
    } as any;
    const eventBus = { publish: vi.fn().mockResolvedValue(undefined), subscribe: vi.fn() } as any;
    const worldState = { updateFloorStatus: vi.fn(), registerWorker: vi.fn() } as any;

    const overseer = new OverseerControlPlane(
      null as any,
      null as any,
      null as any,
      null as any,
      eventBus,
      worldState,
      undefined,
      undefined,
      missionManager,
    ) as any;

    const executors = overseer.getTaskExecutorsForFloors("mis_f07_deliver", "run_f07_deliver");
    const res = await executors.FLOOR_VERIFICATION({
      taskId: "task_f07_verification",
      dependencyOutputs: {},
      payload: {},
    });

    expect(res.status).toBe("OK");
    expect(deliveredFilePath).not.toMatch(/^s3:\/\//);
    expect(fs.existsSync(deliveredFilePath)).toBe(false);
    expect(saveJobManifestMock).toHaveBeenCalledWith(
      "job_f07_deliver",
      expect.objectContaining({
        driveFileId: "drv_live_123",
        deliveryTarget: "CLOUDINARY",
        deliveryStatus: "CLOUDINARY_UPLOADED",
        cloudinaryUrl: "https://res.cloudinary.com/demo/video/upload/v1/short.mp4",
      }),
    );
  });
});
