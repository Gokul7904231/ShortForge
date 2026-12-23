/**
 * Wave 6 — Firestore `fleet_nodes` mirror.
 *
 * Mirrors InstaBox wake/heartbeat metadata (`awakeSince`, `lastAsleepAt`,
 * `status`) into a shared Firestore collection so Vercel serverless instances
 * share multi-instance wake state instead of relying only on the local
 * `instabox_fleet_state.json` file.
 */

import { db } from "@/lib/firebase-admin";
import {
  CONTROLLER_NODE_ID,
  TARGET_WORKER_NODES,
  isBlockedInstaBoxNode,
  type FleetNodeRecord,
  type FleetNodeStatus,
} from "./wake-client";

export const FLEET_NODES_COLLECTION = "fleet_nodes";

export type { FleetNodeRecord, FleetNodeStatus };

/** Allowed fleet nodes: controller box1 + the 11 workers. box9 is excluded. */
export const ALLOWED_FLEET_NODES: readonly string[] = [
  CONTROLLER_NODE_ID,
  ...TARGET_WORKER_NODES,
];

function normalizeNodeId(nodeId: string): string {
  return String(nodeId || "").trim().replace(/^instabox-/, "");
}

export function isAllowedFleetNode(nodeId: string): boolean {
  const id = normalizeNodeId(nodeId);
  if (!id || isBlockedInstaBoxNode(id)) return false;
  return ALLOWED_FLEET_NODES.includes(id);
}

export async function readFleetNodes(): Promise<FleetNodeRecord[]> {
  const snap: any = await db.collection(FLEET_NODES_COLLECTION).get();
  const docs = Array.isArray(snap?.docs) ? snap.docs : [];
  return docs
    .map((d: any) => {
      const data = typeof d?.data === "function" ? d.data() : d?.data || {};
      const nodeId = String(data?.nodeId || d?.id || "");
      return {
        nodeId,
        status: (data?.status || "ASLEEP") as FleetNodeStatus,
        awakeSince: data?.awakeSince,
        lastAsleepAt: data?.lastAsleepAt,
        lastHeartbeatAt: data?.lastHeartbeatAt,
      } as FleetNodeRecord;
    })
    .filter((n: FleetNodeRecord) => isAllowedFleetNode(n.nodeId));
}

export async function upsertFleetNode(record: FleetNodeRecord): Promise<boolean> {
  if (!isAllowedFleetNode(record.nodeId)) return false;
  const id = normalizeNodeId(record.nodeId);
  await db
    .collection(FLEET_NODES_COLLECTION)
    .doc(id)
    .set(
      {
        nodeId: id,
        status: record.status,
        awakeSince: record.awakeSince ?? null,
        lastAsleepAt: record.lastAsleepAt ?? null,
        lastHeartbeatAt: record.lastHeartbeatAt ?? null,
      },
      { merge: true },
    );
  return true;
}

export async function markNodeAwake(
  nodeId: string,
  at: string = new Date().toISOString(),
): Promise<boolean> {
  if (!isAllowedFleetNode(nodeId)) return false;
  const existing = await readNode(nodeId);
  return upsertFleetNode({
    nodeId: normalizeNodeId(nodeId),
    status: "AWAKE",
    awakeSince: existing?.status === "AWAKE" && existing.awakeSince ? existing.awakeSince : at,
    lastAsleepAt: existing?.lastAsleepAt,
    lastHeartbeatAt: at,
  });
}

export async function markNodeAsleep(
  nodeId: string,
  at: string = new Date().toISOString(),
): Promise<boolean> {
  if (!isAllowedFleetNode(nodeId)) return false;
  const existing = await readNode(nodeId);
  return upsertFleetNode({
    nodeId: normalizeNodeId(nodeId),
    status: "ASLEEP",
    awakeSince: undefined,
    lastAsleepAt: at,
    lastHeartbeatAt: existing?.lastHeartbeatAt,
  });
}

export async function markNodeDraining(nodeId: string): Promise<boolean> {
  if (!isAllowedFleetNode(nodeId)) return false;
  const existing = await readNode(nodeId);
  return upsertFleetNode({
    nodeId: normalizeNodeId(nodeId),
    status: "DRAINING",
    awakeSince: existing?.awakeSince,
    lastAsleepAt: existing?.lastAsleepAt,
    lastHeartbeatAt: existing?.lastHeartbeatAt,
  });
}

async function readNode(nodeId: string): Promise<FleetNodeRecord | null> {
  const id = normalizeNodeId(nodeId);
  if (!isAllowedFleetNode(id)) return null;
  const snap: any = await db.collection(FLEET_NODES_COLLECTION).doc(id).get();
  if (!snap?.exists) return null;
  const data = typeof snap.data === "function" ? snap.data() : null;
  if (!data) return null;
  return {
    nodeId: id,
    status: (data.status || "ASLEEP") as FleetNodeStatus,
    awakeSince: data.awakeSince ?? undefined,
    lastAsleepAt: data.lastAsleepAt ?? undefined,
    lastHeartbeatAt: data.lastHeartbeatAt ?? undefined,
  };
}
