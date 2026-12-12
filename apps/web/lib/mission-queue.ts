/**
 * Durable mission hand-off queue.
 *
 * Vercel only admits: it writes the job manifest and one queue document, then
 * hands off. The orchestrator (box1) claims the document atomically before it
 * runs the content phase and the DAG, so a job can never run twice and a
 * crashed dispatch leaves a claimable request behind.
 */

import { db } from "./firebase-admin";

export type MissionRequestStatus = "pending" | "claimed" | "completed" | "failed";

export interface MissionRequest {
  jobId: string;
  missionId?: string;
  status: MissionRequestStatus;
  attempts: number;
  enqueuedAt: string;
  claimedAt?: string;
  claimedBy?: string;
  finishedAt?: string;
  error?: string;
}

const COLLECTION = "mission_requests";

export async function enqueueMission(input: {
  jobId: string;
  missionId?: string;
}): Promise<MissionRequest> {
  const record: MissionRequest = {
    jobId: input.jobId,
    status: "pending",
    attempts: 0,
    enqueuedAt: new Date().toISOString(),
  };
  if (input.missionId) record.missionId = input.missionId;
  await db.collection(COLLECTION).doc(input.jobId).set(record, { merge: true });
  return record;
}

/**
 * Durable admission: the job manifest and its queue request are committed in
 * one batch, so a 202 can never point at a job that was not written.
 */
export async function admitMission(input: {
  jobId: string;
  missionId?: string;
  manifest: Record<string, any>;
}): Promise<void> {
  const now = new Date().toISOString();
  // Firestore rejects undefined values; the manifest is plain JSON data.
  const manifest = JSON.parse(JSON.stringify(input.manifest));
  const batch = db.batch();
  batch.set(db.collection("videos").doc(input.jobId), { ...manifest, updatedAt: now }, { merge: true });
  const request: Record<string, any> = {
    jobId: input.jobId,
    status: "pending",
    attempts: 0,
    enqueuedAt: now,
  };
  if (input.missionId) request.missionId = input.missionId;
  batch.set(db.collection(COLLECTION).doc(input.jobId), request, { merge: true });
  await batch.commit();
}

export async function readMissionRequest(jobId: string): Promise<MissionRequest | null> {
  const snap: any = await db.collection(COLLECTION).doc(jobId).get();
  if (!snap?.exists) return null;
  return { jobId, ...snap.data() } as MissionRequest;
}

/**
 * Claim pending work. Returns null when the request is missing, already
 * claimed, or already finished — the caller must not run the mission then.
 */
export async function claimMissionRequest(
  jobId: string,
  claimedBy: string,
): Promise<MissionRequest | null> {
  return await db.runTransaction(async (tx) => {
    const ref = db.collection(COLLECTION).doc(jobId);
    const snap: any = await tx.get(ref);
    if (!snap?.exists) return null;

    const current = snap.data() as MissionRequest;
    if (current.status !== "pending") return null;

    const claimed: MissionRequest = {
      ...current,
      status: "claimed",
      attempts: (current.attempts || 0) + 1,
      claimedBy,
      claimedAt: new Date().toISOString(),
    };
    tx.set(ref, claimed, { merge: true });
    return { ...claimed, jobId };
  });
}

export async function finishMissionRequest(
  jobId: string,
  status: Extract<MissionRequestStatus, "completed" | "failed">,
  error?: string,
): Promise<void> {
  // Firestore rejects the whole document when a field is undefined, so the
  // error field is only written when there is one.
  const patch: Record<string, any> = { status, finishedAt: new Date().toISOString() };
  if (error) patch.error = error;
  await db.collection(COLLECTION).doc(jobId).set(patch, { merge: true });
}
