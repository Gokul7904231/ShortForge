import { NextRequest, NextResponse } from "next/server";
import { verifyAuthAndRole } from "@/lib/auth/auth";
import { getFactoryOSController } from "@/lib/overseer/factoryos-runtime";

export async function GET(request: NextRequest) {
  try {
    const user = await verifyAuthAndRole(request, "ADMIN");

    if (Boolean(process.env.VERCEL)) {
      const orchestratorUrl = (process.env.ORCHESTRATOR_URL || "").trim().replace(/\/+$/, "");
      if (orchestratorUrl) {
        try {
          const headers: Record<string, string> = {};
          const internalSecret = (process.env.INTERNAL_API_SECRET_KEY || "").trim();
          if (internalSecret) {
            headers["Authorization"] = `Bearer ${internalSecret}`;
          } else {
            const cookie = request.headers.get("cookie");
            if (cookie) headers["Cookie"] = cookie;
          }
          const upstream = await fetch(`${orchestratorUrl}/api/overseer/agents`, {
            headers,
            signal: AbortSignal.timeout(5000),
          });
          if (upstream.ok) {
            const payload = await upstream.json();
            return NextResponse.json(payload, { status: 200 });
          }
        } catch (proxyErr: any) {
          console.warn("[OverseerAgents] Orchestrator proxy unavailable:", proxyErr?.message || proxyErr);
        }
      }

      return NextResponse.json({
        success: true,
        degraded: true,
        source: "vercel_fallback",
        data: {
          agents: [
            { agentId: "overseer", name: "Overseer", role: "OVERSEER", specialization: "Factory command and mission orchestration" },
            { agentId: "ascalon", name: "Ascalon", role: "COGNITIVE", specialization: "Cognitive synthesis and bounded decision support" },
            { agentId: "validator", name: "Validator", role: "VALIDATOR", specialization: "Independent verification and proof" },
          ],
        },
      });
    }

    const controller = await getFactoryOSController();
    const workforce = await controller.agentWorkforceStore.list({
      principalId: user.uid || "operator_dev",
      workspaceRole: (user.role === "USER" ? "EDITOR" : user.role) as "OWNER" | "ADMIN" | "EDITOR" | "VIEWER",
    });
    const slayers = controller.slayerEngine.getAllSlayers().map((item) => ({
      agentId: item.config.agentId,
      name: item.config.name,
      role: "SLAYER",
      specialization: item.config.specialization,
    }));
    const healers = controller.healerEngine.getAllHealers().map((item) => ({
      agentId: item.config.healerId,
      name: item.config.name,
      role: "HEALER",
      specialization: item.config.specialization,
    }));

    const workforceAgents = workforce.agents.filter((agent) => agent.status === "ACTIVE").map((agent) => ({
      agentId: agent.agentId,
      name: agent.name,
      role: agent.role,
      specialization: agent.specialization,
      status: agent.status,
      preferredModel: agent.preferredModel,
      allowedCapabilities: agent.allowedCapabilities,
      responseMode: agent.responseMode,
      workforceManaged: true,
    }));

    return NextResponse.json({
      success: true,
      data: {
        agents: [
          { agentId: "overseer", name: "Overseer", role: "OVERSEER", specialization: "Factory command and mission orchestration" },
          { agentId: "ascalon", name: "Ascalon", role: "COGNITIVE", specialization: "Cognitive synthesis and bounded decision support" },
          { agentId: "validator", name: "Validator", role: "VALIDATOR", specialization: "Independent verification and proof" },
          ...slayers,
          ...healers,
          ...workforceAgents,
        ],
      },
    });
  } catch (error: any) {
    const status = error?.status || (error?.message?.includes("Forbidden") ? 403 : error?.message?.includes("Unauthorized") ? 401 : 500);
    return NextResponse.json({ success: false, error: error?.message || "Failed to fetch agent roster." }, { status });
  }
}
