import { NextRequest, NextResponse } from "next/server";
import { claimMissionRequest } from "@/lib/mission-queue";
import { runQueuedMission } from "@/lib/generate-video-mission";

export const dynamic = "force-dynamic";

/**
 * Orchestrator-side intake. Vercel admits a job and posts the jobId here; this
 * host claims the queue document (so one job runs once) and executes it in the
 * background. The caller only waits for the claim, never for the DAG.
 */
export async function POST(request: NextRequest) {
  // Missions need a writable host and the on-disk FactoryOS state; the control
  // plane must never execute one.
  if (process.env.VERCEL) {
    return NextResponse.json(
      { error: "Mission intake must run on the orchestrator", code: "INTAKE_WRONG_HOST" },
      { status: 503 },
    );
  }

  const configured = process.env.MISSION_INTAKE_SECRET || process.env.INSTABOX_CONTROL_PLANE_ADMIN_SECRET;
  if (!configured) {
    return NextResponse.json(
      { error: "Mission intake is not configured (MISSION_INTAKE_SECRET missing)", code: "INTAKE_NOT_CONFIGURED" },
      { status: 503 },
    );
  }

  const presented =
    request.headers.get("x-mission-intake-secret") ||
    (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!presented || presented !== configured) {
    return NextResponse.json({ error: "Unauthorized mission intake", code: "UNAUTHORIZED" }, { status: 401 });
  }

  const body: any = await request.json().catch(() => ({}));
  const jobId = typeof body?.jobId === "string" ? body.jobId.trim() : "";
  if (!jobId) {
    return NextResponse.json({ error: "jobId is required", code: "BAD_REQUEST" }, { status: 400 });
  }

  const claimed = await claimMissionRequest(jobId, process.env.INSTABOX_MACHINE_NAME || "box1");
  if (!claimed) {
    return NextResponse.json(
      { error: `Mission ${jobId} is not claimable (unknown, already claimed, or finished)`, code: "NOT_CLAIMABLE" },
      { status: 409 },
    );
  }

  void runQueuedMission(jobId).catch((err: any) => {
    console.error(`[MissionIntake] job ${jobId} failed:`, err?.message ?? err);
  });

  return NextResponse.json({ jobId, status: "claimed", attempts: claimed.attempts }, { status: 202 });
}
