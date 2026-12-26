import { NextResponse } from "next/server";
import { verifyAuthAndRole } from "@/lib/auth/auth";
import { runTierBJudgeForRun } from "@/factoryos/core/observability/AgentEvaluator";

export const dynamic = "force-dynamic";

function authErrorStatus(err: unknown): number {
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("Unauthorized") || msg.includes("missing") || msg.includes("token")) return 401;
  if (msg.includes("Forbidden") || msg.includes("Role") || msg.includes("ADMIN")) return 403;
  return 500;
}

export async function POST(req: Request) {
  try {
    await verifyAuthAndRole(req, "ADMIN");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unauthorized";
    return NextResponse.json({ error: msg }, { status: authErrorStatus(err) });
  }

  let body: { runId?: string };
  try {
    body = (await req.json()) as { runId?: string };
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const runId = (body.runId ?? "").trim();
  if (!runId) {
    return NextResponse.json({ error: "RUN_ID_REQUIRED" }, { status: 400 });
  }

  try {
    const receipt = await runTierBJudgeForRun(runId);
    return NextResponse.json({ ok: true, receipt });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "TIER_B_FAILED";
    const status = msg.startsWith("RUN_NOT_FOUND") ? 404 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
