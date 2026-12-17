import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DriveDeliveryAdapter } from "../core/adapters/DriveDeliveryAdapter";
import { DriveConnectionManager } from "../../lib/drive/DriveConnectionManager";
import { GoogleDriveProvider } from "../../storage/providers/google-drive";
import { CloudinaryStorageProvider } from "../../storage/providers/cloudinary";

describe("Publish chain isolation & fallbacks (b) Drive, (c) Cloudinary, (d) Outbox/Library", () => {
  let tmpDir: string;
  let videoPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pub-"));
    videoPath = path.join(tmpDir, "test_short.mp4");
    fs.writeFileSync(videoPath, Buffer.from("ftypmp42testbytes"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("NEVER falls back to admin SYSTEM_JOB Drive when a user job (ownerId present) has Drive disconnected", async () => {
    const resolveSpy = vi
      .spyOn(DriveConnectionManager, "resolveDriveConnection")
      .mockResolvedValue({
        type: "USER_CONNECTION",
        status: "DRIVE_NOT_CONNECTED",
        error: "User has not connected Drive",
      });
    const driveUploadSpy = vi.spyOn(GoogleDriveProvider, "upload");
    const cldSpy = vi
      .spyOn(CloudinaryStorageProvider.prototype, "upload")
      .mockRejectedValue(new Error("Cloudinary disabled for this test"));

    const adapter = new DriveDeliveryAdapter(tmpDir);
    const res = await adapter.processDelivery({
      id: "job_user_isolated",
      userId: "user_tenant_123",
      topic: "Isolated Short",
      videoArtifact: { filePath: videoPath },
    } as any);

    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(resolveSpy).toHaveBeenCalledWith({ ownerId: "user_tenant_123", purpose: "USER_JOB" });
    expect(driveUploadSpy).not.toHaveBeenCalled();
    expect(res.deliveryMethod).toBe("LOCAL_OUTBOX");
    expect(res.verified).toBe(true);
    expect(res.sha256).toHaveLength(64);
    cldSpy.mockRestore();
  });

  it("uses (b) Google Drive for connected system/user jobs", async () => {
    vi.spyOn(DriveConnectionManager, "resolveDriveConnection").mockResolvedValue({
      type: "ADMIN_CONNECTION",
      status: "CONNECTED",
      clientId: "cid",
      clientSecret: "csec",
      refreshToken: "rtok",
      folderId: "fld_1",
    });
    vi.spyOn(GoogleDriveProvider, "upload").mockResolvedValue({
      fileId: "drv_file_999",
      folderId: "fld_1",
      createdAt: new Date().toISOString(),
    } as any);

    const adapter = new DriveDeliveryAdapter(tmpDir);
    const res = await adapter.processDelivery({
      id: "job_sys_drive",
      topic: "Drive Test",
      videoArtifact: { filePath: videoPath },
    } as any);

    expect(res.deliveryMethod).toBe("GOOGLE_DRIVE");
    expect(res.driveFileId).toBe("drv_file_999");
    expect(res.verified).toBe(true);
  });

  it("falls back to (c) Cloudinary public link when user Drive is disconnected and Cloudinary is configured", async () => {
    process.env.CLOUDINARY_CLOUD_NAME = "demo";
    process.env.CLOUDINARY_API_KEY = "key";
    process.env.CLOUDINARY_API_SECRET = "secret";

    vi.spyOn(DriveConnectionManager, "resolveDriveConnection").mockResolvedValue({
      type: "USER_CONNECTION",
      status: "DRIVE_NOT_CONNECTED",
    });
    vi.spyOn(CloudinaryStorageProvider.prototype, "upload").mockResolvedValue({
      fileId: "ai_shorts/job_cld_1",
      url: "https://res.cloudinary.com/demo/video/upload/v1/ai_shorts/job_cld_1.mp4",
      viewLink: "https://res.cloudinary.com/demo/video/upload/v1/ai_shorts/job_cld_1.mp4",
      downloadLink: "https://res.cloudinary.com/demo/video/upload/v1/ai_shorts/job_cld_1.mp4",
      provider: "cloudinary",
    } as any);

    const adapter = new DriveDeliveryAdapter(tmpDir);
    const res = await adapter.processDelivery({
      id: "job_cld_1",
      userId: "user_no_drive",
      topic: "Cloudinary Fallback",
      videoArtifact: { filePath: videoPath },
    } as any);

    expect(res.deliveryMethod).toBe("CLOUDINARY");
    expect(res.storageUrl).toContain("https://res.cloudinary.com/");
    expect(res.verified).toBe(true);
  });

  it("drains LOCAL_OUTBOX records via drainOutbox() when Drive is connected", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "job_drain_1_outbox.json"),
      JSON.stringify({
        jobId: "job_drain_1",
        videoFilePath: videoPath,
        status: "UPLOADED",
        attempts: 1,
        deliveryArtifact: { deliveryMethod: "LOCAL_OUTBOX", verified: true, storageUrl: videoPath },
      }),
    );

    vi.spyOn(DriveConnectionManager, "resolveDriveConnection").mockResolvedValue({
      type: "ADMIN_CONNECTION",
      status: "CONNECTED",
      clientId: "cid",
      clientSecret: "csec",
      refreshToken: "rtok",
      folderId: "fld_1",
    });
    vi.spyOn(GoogleDriveProvider, "upload").mockResolvedValue({
      fileId: "drv_drained_1",
      folderId: "fld_1",
      createdAt: new Date().toISOString(),
    } as any);

    const adapter = new DriveDeliveryAdapter(tmpDir);
    const drained = await adapter.drainOutbox();
    expect(drained).toHaveLength(1);
    expect(drained[0].deliveryArtifact?.deliveryMethod).toBe("GOOGLE_DRIVE");
    expect(drained[0].deliveryArtifact?.driveFileId).toBe("drv_drained_1");
  });
});
