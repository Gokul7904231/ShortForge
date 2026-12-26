import { NextResponse } from "next/server";
import { runTierBJudgeForRun } from "@/factoryos/core/observability/AgentEvaluator";
import {
  authorizeObservabilityAdmin,
  proxyObservabilityToOrchestrator,
} from "@/factoryos/core/observability/ObservabilityAdminGateway";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const auth = await authorizeObservabilityAdmin(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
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

  const proxied = await proxyObservabilityToOrchestrator(
    req,
    "/api/admin/observability/eval/tier-b",
    {
      ok: false,
      error: "CONTROL_PLANE_UNREACHABLE",
      runId,
    },
    { body: JSON.stringify({ runId }) },
  );
  if (proxied) return proxied;

  try {
    const receipt = await runTierBJudgeForRun(runId);
    return NextResponse.json({ ok: true, receipt });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "TIER_B_FAILED";
    const status = msg.startsWith("RUN_NOT_FOUND") ? 404 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
