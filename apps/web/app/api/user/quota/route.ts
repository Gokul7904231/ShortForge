import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/auth";
import type { AdminUser } from "@/lib/auth/types";
import { getTreasuryRuntime } from "@/factoryos/core/treasury/TreasuryRuntime";
import { TreasuryQuotaAdmission } from "@/factoryos/core/treasury/TreasuryQuotaAdmission";

export async function GET(request: NextRequest) {
  let user: AdminUser;
  try {
    ({ user } = await verifySession(request));
  } catch (err: any) {
    const status = err?.status ?? (err?.message?.includes("Unauthorized") ? 401 : 503);
    return NextResponse.json(
      { success: false, error: err?.message || "Authentication verification failed" },
      { status },
    );
  }

  try {
    const quota = await new TreasuryQuotaAdmission(
      await getTreasuryRuntime(),
    ).getGenerationQuota(user.uid, user.role);

    const normalizedLimit = Number.isFinite(quota.limit) ? quota.limit : null;
    const normalizedRemaining = Number.isFinite(quota.remaining) ? quota.remaining : null;
    return NextResponse.json({
      success: true,
      quota: { ...quota, limit: normalizedLimit, remaining: normalizedRemaining },
    });
  } catch (quotaErr: any) {
    console.error("[Quota API] Treasury quota unavailable:", quotaErr?.message);
    return NextResponse.json(
      { success: false, error: "Quota service temporarily unavailable", retryable: true },
      { status: 503 },
    );
  }
}
