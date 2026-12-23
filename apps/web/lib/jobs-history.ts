import { db } from "./firebase-admin";

export interface VideoJob {
  id: string;
  jobId: string;
  userId: string;
  script: string;
  contentType: "MOTIVATIONAL" | "FACTS" | "STORY" | "QUIZ_SHORTS";
  videoUrl: string | null;
  localVideoPath?: string | null;
  cloudinaryPublicId: string | null;
  status: "queued" | "processing" | "completed" | "failed" | "purged";
  progress?: number;
  createdAt: any;
  renderDurationSeconds: number;
  videoSizeMb: number;
  topic?: string;
  thumbnailUrl?: string;
  renderProfile?: string;
  fps?: number;
  resolution?: string;
  timings?: any;
  cache?: any;
  quizData?: any;
  scenes?: any;
  error?: string;
  errorMessage?: string;
  missionId?: string;
  executionToken?: string;
  executionAuthority?: string;
  tier?: string;
  targetWorkerPool?: string;
  duration?: number;
  downloadUrl?: string;
  completedAt?: string;
  updatedAt?: string;
  remoteState?: string;
  artifactSha256?: string;
  telemetry?: any;
}

const inMemoryJobs = new Map<string, VideoJob>();
const TERMINAL_JOB_STATUSES = new Set<VideoJob["status"]>(["completed", "failed", "purged"]);

export function getInMemoryJobs(): Map<string, VideoJob> {
  return inMemoryJobs;
}

// Replaces reading a local index.json file
export async function getJobsIndex(userId: string = "anonymous"): Promise<VideoJob[]> {
  const localList = Array.from(inMemoryJobs.values()).filter(j => userId === "anonymous" || j.userId === userId);

  if (db) {
    try {
      const snapshot = await db
        .collection("videos")
        .where("userId", "==", userId)
        .orderBy("createdAt", "desc")
        .get();

      const jobs: VideoJob[] = [];
      snapshot.forEach((doc) => {
        const data = doc.data();
        jobs.push({ id: doc.id, jobId: doc.id, ...data } as VideoJob);
      });
      return jobs.length > 0 ? jobs : localList;
    } catch {
      return localList;
    }
  }
  return localList;
}

// Replaces writing to individual local JSON sheets
export async function saveJobManifest(jobId: string, payload: Partial<VideoJob>): Promise<void> {
  const existingInMemory = inMemoryJobs.get(jobId);
  if (existingInMemory && TERMINAL_JOB_STATUSES.has(existingInMemory.status)) {
    return;
  }

  const nowIso = new Date().toISOString();
  const partialUpdate = JSON.parse(JSON.stringify({ ...payload, updatedAt: nowIso })) as Partial<VideoJob>;

  if (db) {
    try {
      const docRef = db.collection("videos").doc(jobId);
      await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(docRef);
        const remoteData = snap.exists ? (snap.data() as Partial<VideoJob> | undefined) : undefined;
        const currentStatus = remoteData?.status;
        if (currentStatus && TERMINAL_JOB_STATUSES.has(currentStatus)) {
          inMemoryJobs.set(jobId, { id: jobId, jobId, ...remoteData } as VideoJob);
          return;
        }
        const writePayload = snap.exists
          ? partialUpdate
          : JSON.parse(
              JSON.stringify({
                id: jobId,
                jobId,
                userId: "anonymous",
                script: "",
                contentType: "QUIZ_SHORTS",
                videoUrl: null,
                cloudinaryPublicId: null,
                status: "queued",
                createdAt: nowIso,
                renderDurationSeconds: 0,
                videoSizeMb: 0,
                ...partialUpdate,
              }),
            );
        tx.set(docRef, writePayload, { merge: true });
        inMemoryJobs.set(jobId, {
          ...(existingInMemory || {}),
          ...(remoteData || {}),
          ...writePayload,
          id: jobId,
          jobId,
        } as VideoJob);
      });
    } catch (err: any) {
      console.warn("[JobsHistory] Firestore write warning:", err.message);
    }
    return;
  }

  const base = existingInMemory || {
    id: jobId,
    jobId,
    userId: "anonymous",
    script: "",
    contentType: "QUIZ_SHORTS",
    videoUrl: null,
    cloudinaryPublicId: null,
    status: "queued",
    createdAt: nowIso,
    renderDurationSeconds: 0,
    videoSizeMb: 0,
  };
  inMemoryJobs.set(jobId, { ...base, ...partialUpdate } as VideoJob);
}

// Replaces fetching a local file sheet
export async function readJobManifest(jobId: string): Promise<VideoJob | null> {
  if (inMemoryJobs.has(jobId)) {
    return inMemoryJobs.get(jobId) || null;
  }
  if (db) {
    try {
      const doc = await db.collection("videos").doc(jobId).get();
      if (!doc.exists) return null;
      const data = doc.data();
      return { id: doc.id, jobId: doc.id, ...data } as VideoJob;
    } catch {
      return null;
    }
  }
  return null;
}

// Keep backward compatible writeJobManifest/upsertJobIndexItem exports for compatibility
export async function writeJobManifest(jobId: string, manifest: any) {
  await saveJobManifest(jobId, manifest);
}

export async function upsertJobIndexItem(item: any) {
  await saveJobManifest(item.jobId, item);
}
