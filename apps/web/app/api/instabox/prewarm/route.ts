import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/auth";
import { isAdminUser } from "@/lib/auth/roles";
import {
  canPrewarm,
  cohortSize,
  selectCohort,
  wakeFleetCascade,
  type FleetNodeRecord,
} from "@/lib/instabox/wake-client";
import { readFleetNodes } from "@/lib/instabox/fleet-nodes";

const USER_RATE_WINDOW_MS = 60_000;
const USER_MAX_REQUESTS = 5;
const FIRESTORE_WRITE_BUDGET_MS = 1500;
const userRequests = new Map<string, number[]>();

async function durableJobWrite(cohortId: string, shards: number): Promise<void> {
  try {
    const mod = await import("@/lib/firebase-admin");
    const db: any = (mod as any).db;
    if (!db) return;
    const write = db
      .collection("videos")
      .doc(`prewarm-${cohortId}`)
      .set(
        {
          kind: "PREWARM_INTENT",
          cohortId,
          shards,
          requestedAt: new Date().toISOString(),
          status: "WAKING",
        },
        { merge: true },
      );
    await Promise.race([
      Promise.resolve(write).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, FIRESTORE_WRITE_BUDGET_MS)),
    ]);
  } catch {
    // best-effort durable write; wake still proceeds
  }
}

export async function POST(request: NextRequest) {
  let user: any;
  try {
    ({ user } = await verifySession(request));
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body: any = await request.json().catch(() => ({}));
  const cohortId = String(body?.cohortId || "quick-generate").trim() || "quick-generate";
  const shards = Number.isFinite(Number(body?.shards)) ? Number(body.shards) : 6;
  const now = Date.now();

  if (!isAdminUser(user?.role)) {
    const uid = String(user?.uid || "unknown");
    const history = (userRequests.get(uid) || []).filter((t) => now - t < USER_RATE_WINDOW_MS);
    if (history.length >= USER_MAX_REQUESTS) {
      return NextResponse.json(
        { error: "Too many prewarm requests. Please wait before retrying.", code: "RATE_LIMITED" },
        { status: 429 },
      );
    }
    history.push(now);
    userRequests.set(uid, history);
  }

  // 45s per-cohort debounce cooldown.
  if (!canPrewarm(cohortId, now)) {
    return NextResponse.json(
      { ok: true, debounced: true, cohortId, status: "COOLDOWN" },
      { status: 202 },
    );
  }

  // Durable Firestore `videos` job write BEFORE wake.
  await durableJobWrite(cohortId, shards);

  // Scoped cohort selection (freshest/longest-asleep workers, min(ceil(shards/3),6)).
  let targetWorkers: string[] = [];
  try {
    const nodes: FleetNodeRecord[] = await readFleetNodes();
    targetWorkers = selectCohort(nodes, shards, now);
  } catch {
    targetWorkers = [];
  }
  if (targetWorkers.length === 0) {
    // No Firestore fleet mirror yet: derive the scoped cohort size directly.
    targetWorkers = ["box2", "box3"].slice(0, Math.max(1, cohortSize(shards)));
  }

  // Fire-and-forget wake cascade; never block the 202 response.
  void wakeFleetCascade({ targetWorkers }).catch(() => {});

  return NextResponse.json(
    { ok: true, cohortId, shards, targetWorkers, wakeWorkers: cohortSize(shards), status: "WAKING" },
    { status: 202 },
  );
}
