import { NextResponse } from "next/server";
import { verifyAuthAndRole } from "@/lib/auth/auth";
import type { AgentSnapshot } from "@/factoryos/core/observability/AgentObservabilityContracts";
import { AgentTelemetryStore } from "@/factoryos/core/observability/AgentTelemetryStore";
import { computeScorecard } from "@/factoryos/core/observability/AgentEvaluator";

export const dynamic = "force-dynamic";

function authErrorStatus(err: unknown): number {
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("Unauthorized") || msg.includes("missing") || msg.includes("token")) return 401;
  if (msg.includes("Forbidden") || msg.includes("Role") || msg.includes("ADMIN")) return 403;
  return 500;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ agentId: string }> },
) {
  try {
    await verifyAuthAndRole(req, "ADMIN");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unauthorized";
    return NextResponse.json({ error: msg }, { status: authErrorStatus(err) });
  }

  const { agentId } = await context.params;
  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get("limit") ?? 25);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, rawLimit), 100) : 25;

  const store = AgentTelemetryStore.getInstance();
  const runs = store.getRunsForAgent(agentId, limit);
  const evals = store.getEvalsForAgent(agentId, limit);

  const snapshot: AgentSnapshot = {
    agentId,
    window: "24h",
    generatedAt: new Date().toISOString(),
    dataSource: store.getDataSource(),
    scorecard: computeScorecard(agentId, "24h", runs, evals),
    runs,
    evals,
  };

  return NextResponse.json(snapshot);
}
