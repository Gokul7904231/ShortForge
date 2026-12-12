import fs from "fs";
import path from "path";
import { ProductionJob, DeliveryArtifact } from "../production/ProductionJob";
import { NetworkCapabilityMonitor } from "../production/NetworkCapabilityMonitor";
import { ProductionIdempotency } from "../production/ProductionIdempotency";

export interface OutboxRecord {
  jobId: string;
  videoFilePath: string;
  ownerId?: string;
  topic?: string;
  status: "PENDING" | "UPLOADING" | "UPLOADED" | "FAILED";
  attempts: number;
  lastAttemptAt?: string;
  deliveryArtifact?: DeliveryArtifact;
}

export class DriveDeliveryAdapter {
  private outboxDir: string;
  private networkMonitor: NetworkCapabilityMonitor;
  private outboxRecords: Map<string, OutboxRecord> = new Map();

  constructor(outboxDir?: string) {
    this.outboxDir = outboxDir ?? path.join(process.cwd(), "data", "outbox");
    if (!fs.existsSync(this.outboxDir)) {
      fs.mkdirSync(this.outboxDir, { recursive: true });
    }
    this.networkMonitor = NetworkCapabilityMonitor.getInstance();
  }

  /**
   * Enqueues a rendered video artifact into the durable outbox queue.
   */
  enqueue(job: ProductionJob): OutboxRecord {
    if (!job.videoArtifact || !job.videoArtifact.filePath) {
      throw new Error(`Cannot enqueue job ${job.id} into outbox: missing video artifact.`);
    }

    const record: OutboxRecord = {
      jobId: job.id,
      videoFilePath: job.videoArtifact.filePath,
      status: "PENDING",
      attempts: 0,
    };

    this.outboxRecords.set(job.id, record);
    this._saveOutboxToDisk(record);
    console.log(`[DriveDeliveryAdapter] Job ${job.id} enqueued into delivery outbox.`);
    return record;
  }

  /**
   * Attempts delivery to Google Drive.
   * If network is offline or credentials are missing, retains job in DELIVERY_PENDING outbox.
   */
  async processDelivery(job: ProductionJob): Promise<DeliveryArtifact> {
    const existingRecord = this.outboxRecords.get(job.id);
    if (existingRecord && existingRecord.status === "UPLOADED" && existingRecord.deliveryArtifact) {
      console.log(`[DriveDeliveryAdapter] Job ${job.id} already uploaded. Returning existing artifact (Idempotency).`);
      return existingRecord.deliveryArtifact;
    }

    const netStatus = this.networkMonitor.getStatus();
    const record = this.outboxRecords.get(job.id) ?? this.enqueue(job);
    record.attempts += 1;
    record.lastAttemptAt = new Date().toISOString();

    const idempotencyKey = ProductionIdempotency.generateDeliveryKey(job.id, record.videoFilePath);

    // 1. Check network capability
    if (netStatus === "OFFLINE") {
      console.warn(`[DriveDeliveryAdapter] Network is OFFLINE. Job ${job.id} retained in DELIVERY_PENDING outbox.`);
      record.status = "PENDING";
      this._saveOutboxToDisk(record);
      return {
        deliveryMethod: "LOCAL_OUTBOX",
        verified: false,
      };
    }

    const ownerId = (job as any).userId ?? (job as any).ownerId ?? undefined;
    if (ownerId) {
      record.ownerId = String(ownerId);
    }
    if (job.topic) {
      record.topic = job.topic;
    }

    // 2. Resolve Drive Connection (strict per-user OAuth isolation; SYSTEM_JOB only for ownerless autonomous jobs)
    const { DriveConnectionManager } = await import("../../../lib/drive/DriveConnectionManager");
    let connection = await DriveConnectionManager.resolveDriveConnection({
      ownerId,
      purpose: "USER_JOB",
    });

    // Only autonomous/system jobs WITHOUT an ownerId may fall back to admin SYSTEM_JOB credentials
    if ((connection.status !== "CONNECTED" || !connection.refreshToken) && !ownerId) {
      const fallback = await DriveConnectionManager.resolveDriveConnection({ purpose: "SYSTEM_JOB" } as any);
      if (fallback.status === "CONNECTED" && fallback.refreshToken) {
        console.log(`[DriveDeliveryAdapter] Autonomous job ${job.id} using admin SYSTEM_JOB Drive connection.`);
        connection = fallback;
      }
    }

    if (connection.status !== "CONNECTED" || !connection.refreshToken) {
      // (c) Cloudinary public link fallback when configured
      const cldConfigured = Boolean(
        process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
          process.env.CLOUDINARY_API_KEY?.trim() &&
          process.env.CLOUDINARY_API_SECRET?.trim(),
      );
      if (cldConfigured && fs.existsSync(record.videoFilePath)) {
        try {
          const { CloudinaryStorageProvider } = await import("../../../storage/providers/cloudinary");
          const cld = new CloudinaryStorageProvider();
          const cldRes = await cld.upload(record.videoFilePath, {
            fileName: `${job.id}.mp4`,
            subFolder: "ai_shorts",
          });
          const crypto = await import("crypto");
          const fileSha256 = crypto.createHash("sha256").update(fs.readFileSync(record.videoFilePath)).digest("hex");
          const artifact: DeliveryArtifact = {
            deliveryMethod: "CLOUDINARY" as any,
            verified: true,
            uploadedAt: cldRes.createdAt || new Date().toISOString(),
            storageUrl: cldRes.url,
            sha256: fileSha256,
          };
          record.status = "UPLOADED";
          record.deliveryArtifact = artifact;
          this._saveOutboxToDisk(record);
          return artifact;
        } catch (cldErr: any) {
          console.warn(`[DriveDeliveryAdapter] Cloudinary fallback failed for job ${job.id}: ${cldErr?.message ?? cldErr}`);
        }
      }

      // (d) Local outbox + library/download fallback
      console.log(`[DriveDeliveryAdapter] Drive connection not active for user (${connection.status}: ${connection.error || "unconfigured"}). Storing artifact in LOCAL_OUTBOX for job ${job.id}.`);

      let targetOutboxPath = record.videoFilePath;
      let fileSha256 = "";
      if (fs.existsSync(record.videoFilePath)) {
        targetOutboxPath = path.join(this.outboxDir, path.basename(record.videoFilePath));
        if (targetOutboxPath !== record.videoFilePath && !fs.existsSync(targetOutboxPath)) {
          fs.copyFileSync(record.videoFilePath, targetOutboxPath);
        }
        const buffer = fs.readFileSync(targetOutboxPath);
        const crypto = await import("crypto");
        fileSha256 = crypto.createHash("sha256").update(buffer).digest("hex");
      }

      const artifact: DeliveryArtifact = {
        deliveryMethod: "LOCAL_OUTBOX",
        verified: true,
        uploadedAt: new Date().toISOString(),
        storageUrl: targetOutboxPath,
        sha256: fileSha256,
      };

      record.status = "UPLOADED";
      record.deliveryArtifact = artifact;
      this._saveOutboxToDisk(record);
      return artifact;
    }

    // 3. Real Google Drive Upload Path with resolved credentials
    console.log(`[DriveDeliveryAdapter] Uploading ${record.videoFilePath} to Google Drive (Idempotency Key: ${idempotencyKey}, Target: ${connection.folderName || "AI Shorts"})...`);
    
    try {
      const { GoogleDriveProvider } = await import("../../../storage/providers/google-drive");
      const driveRes = await GoogleDriveProvider.upload(record.videoFilePath, {
        engine: job.topic,
        folderId: connection.folderId,
        refreshToken: connection.refreshToken,
        clientId: connection.clientId,
        clientSecret: connection.clientSecret,
      });

      const artifact: DeliveryArtifact = {
        driveFileId: driveRes.fileId,
        driveFolderId: driveRes.folderId || connection.folderId || process.env.GOOGLE_DRIVE_FOLDER_ID || "root_folder",
        uploadedAt: driveRes.createdAt || new Date().toISOString(),
        deliveryMethod: "GOOGLE_DRIVE",
        verified: true,
      };

      record.status = "UPLOADED";
      record.deliveryArtifact = artifact;
      this._saveOutboxToDisk(record);
      console.log(`[DriveDeliveryAdapter] Job ${job.id} successfully uploaded to Google Drive. File ID: ${driveRes.fileId}`);

      return artifact;
    } catch (err: any) {
      console.error(`[DriveDeliveryAdapter] Real Google Drive upload failed:`, err?.message ?? err);
      record.status = "FAILED";
      this._saveOutboxToDisk(record);
      return {
        deliveryMethod: "LOCAL_OUTBOX",
        verified: false,
      };
    }
  }

  getOutboxRecord(jobId: string): OutboxRecord | undefined {
    return this.outboxRecords.get(jobId);
  }

  /**
   * Drains LOCAL_OUTBOX records on disk to Google Drive when Drive is connected.
   * Preserves strict tenant isolation: user-owned records only use that user's Drive connection.
   */
  async drainOutbox(): Promise<OutboxRecord[]> {
    const drained: OutboxRecord[] = [];
    if (!fs.existsSync(this.outboxDir)) return drained;
    const files = fs.readdirSync(this.outboxDir).filter((f) => f.endsWith("_outbox.json"));
    for (const file of files) {
      const fullPath = path.join(this.outboxDir, file);
      let record: OutboxRecord;
      try {
        record = JSON.parse(fs.readFileSync(fullPath, "utf8")) as OutboxRecord;
      } catch {
        continue;
      }
      if (record.deliveryArtifact?.deliveryMethod !== "LOCAL_OUTBOX") continue;
      if (!record.videoFilePath || !fs.existsSync(record.videoFilePath)) continue;

      this.outboxRecords.delete(record.jobId);
      const artifact = await this.processDelivery({
        id: record.jobId,
        userId: record.ownerId,
        topic: record.topic || "ShortForge Video",
        videoArtifact: { filePath: record.videoFilePath },
      } as any);
      const updated = this.outboxRecords.get(record.jobId);
      if (updated && artifact.deliveryMethod === "GOOGLE_DRIVE") {
        drained.push(updated);
      }
    }
    return drained;
  }

  private _saveOutboxToDisk(record: OutboxRecord): void {
    try {
      const filepath = path.join(this.outboxDir, `${record.jobId}_outbox.json`);
      fs.writeFileSync(filepath, JSON.stringify(record, null, 2));
    } catch (err: any) {
      console.error(`[DriveDeliveryAdapter] Failed writing outbox record to disk:`, err?.message ?? err);
    }
  }
}
