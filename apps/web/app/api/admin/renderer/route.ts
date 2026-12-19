import { NextResponse } from "next/server";
import { verifyAuthAndRole } from "@/lib/auth/auth";
import { LocalRenderAdapter } from "@/factoryos/core/render/LocalRenderAdapter";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await verifyAuthAndRole(req, "ADMIN");
    const adapter = LocalRenderAdapter.getInstance();
    const health = await adapter.healthCheck();

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      health
    });
  } catch (err: any) {
    const status = err?.status || (err?.message?.includes("Unauthorized") ? 401 : err?.message?.includes("Forbidden") ? 403 : 500);
    return NextResponse.json({
      success: false,
      error: err.message || "Failed to check renderer health"
    }, { status });
  }
}

export async function POST(req: Request) {
  try {
    await verifyAuthAndRole(req, "ADMIN");
    const body = await req.json();
    const { action } = body;

    if (action === "doctor") {
      const adapter = LocalRenderAdapter.getInstance();
      const health = await adapter.healthCheck();
      return NextResponse.json({ success: true, health });
    }

    return NextResponse.json({ success: false, error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err: any) {
    const status = err?.status || (err?.message?.includes("Unauthorized") ? 401 : err?.message?.includes("Forbidden") ? 403 : 500);
    return NextResponse.json({ success: false, error: err.message }, { status });
  }
}
