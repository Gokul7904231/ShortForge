/**
 * Treasury-controlled user entitlement admission.
 *
 * Treasury owns the admission decision. Firestore quota documents remain a
 * compatibility projection for existing UI/history and migration reconciliation.
 */
import { db } from "../../../lib/firebase-admin";
import {
  getUserQuota,
  resolveTier,
  getCalendarMonthBounds,
  type UserQuotaInfo,
  QuotaExceededError,
} from "../../../lib/quota/quota-service";
import {
  entitlementAccountId,
  entitlementLimit,
  entitlementPeriod,
  resolveTreasuryEntitlementTier,
} from "./TreasuryEntitlementPolicy";
import { createTreasuryAccount } from "./TreasuryLedger";
import { computeTreasuryExecutionScopeDigest } from "./TreasuryScope";
import type { TreasuryEconomicPermit, TreasuryReservation } from "./TreasuryContracts";
import type { TreasuryService } from "./TreasuryService";

export interface TreasuryQuotaAdmissionContext {
  readonly userId: string;
  readonly role: string;
  readonly jobId: string;
  readonly missionId: string;
  readonly runId: string;
  readonly overseerCommandId: string;
  readonly expiresAt: string;
}

export interface TreasuryQuotaReservationResult {
  readonly reservation?: TreasuryReservation;
  readonly permit?: TreasuryEconomicPermit;
  readonly quota: UserQuotaInfo;
  readonly unlimited: boolean;
}

function quotaAccountId(userId: string, tier: string): string {
  return entitlementAccountId(
    userId,
    resolveTreasuryEntitlementTier(tier),
  );
}

function buildQuotaAccount(
  quota: UserQuotaInfo,
  accountId: string,
): ReturnType<typeof createTreasuryAccount> {
  const limit = Number.isFinite(quota.limit) ? Math.max(0, quota.limit) : 0;
  const completed = Math.max(
    0,
    Math.min(limit, Math.floor(quota.completed)),
  );
  const reserved = Math.max(
    0,
    Math.min(limit - completed, Math.floor(quota.reserved)),
  );
  const remaining = Math.max(0, limit - completed - reserved);

  return {
    accountId,
    currency: "USD",
    budgetUsd: 0,
    availableUsd: 0,
    reservedUsd: 0,
    settledUsd: 0,
    capacityUnits: limit,
    availableCapacityUnits: remaining,
    reservedCapacityUnits: reserved,
    settledCapacityUnits: completed,
    tokenCapacityUnits: 0,
    availableTokenCapacityUnits: 0,
    reservedTokenCapacityUnits: 0,
    settledTokenCapacityUnits: 0,
    mode: "OPEN",
    version: 1,
    updatedAt: new Date().toISOString(),
  };
}

function buildQuotaInfoFromAccount(
  userId: string,
  tierName: string,
  account: ReturnType<typeof createTreasuryAccount>,
): UserQuotaInfo {
  const tier = resolveTreasuryEntitlementTier(tierName);
  const period = entitlementPeriod(tier);
  const limit = entitlementLimit(tier);
  const completed = Math.max(0, account.settledCapacityUnits);
  const reserved = Math.max(0, account.reservedCapacityUnits);
  const unlimited = !Number.isFinite(limit);

  return {
    userId,
    tier,
    periodType: period.periodType,
    periodStart: period.start,
    periodEnd: period.end,
    limit,
    completed,
    reserved,
    totalUsed: completed + reserved,
    remaining: unlimited
      ? Infinity
      : Math.max(0, limit - completed - reserved),
    isUnlimited: unlimited,
    isExceeded: !unlimited && completed + reserved >= limit,
  };
}

export class TreasuryQuotaAdmission {
  constructor(private readonly treasury: TreasuryService) {}

  async getGenerationQuota(
    userId: string,
    role: string,
  ): Promise<UserQuotaInfo> {
    const tier = resolveTreasuryEntitlementTier(role);
    const accountId = quotaAccountId(userId, role);
    let account = await this.treasury.getLedger().getAccount(accountId);

    if (!account) {
      const legacyQuota = await getUserQuota(userId, role);
      account = await this.treasury.ensureAccount(
        buildQuotaAccount(legacyQuota, accountId),
      );
    }

    return buildQuotaInfoFromAccount(userId, tier, account);
  }

  async reserveGenerationSlot(
    context: TreasuryQuotaAdmissionContext,
  ): Promise<TreasuryQuotaReservationResult> {
    const tier = resolveTreasuryEntitlementTier(context.role);
    const unlimited = tier === "ADMIN" || tier === "OWNER";
    const accountId = quotaAccountId(context.userId, context.role);
    let account = await this.treasury.getLedger().getAccount(accountId);

    if (!account) {
      // One-time migration bootstrap only: read the legacy projection, seed
      // Treasury, then all future admission uses Treasury state.
      const legacyQuota = await getUserQuota(context.userId, context.role);
      const bootstrap = buildQuotaAccount(legacyQuota, accountId);
      account = await this.treasury.ensureAccount(bootstrap);
    }

    const quota = buildQuotaInfoFromAccount(
      context.userId,
      context.role,
      account,
    );

    if (unlimited) {
      return { quota, unlimited: true };
    }

    if (
      quota.isExceeded ||
      quota.remaining <= 0 ||
      account.availableCapacityUnits < 1
    ) {
      throw new QuotaExceededError(
        "Treasury quota exhausted for user " + context.userId,
        quota,
      );
    }

    const response = await this.treasury.reserve({
      commandId: "treasury-quota-" + context.jobId,
      overseerCommandId: context.overseerCommandId,
      issuer: {
        authority: "OVERSEER",
        issuerId: context.overseerCommandId,
      },
      accountId,
      missionId: context.missionId,
      runId: context.runId,
      floorId: "generation-admission",
      taskId: context.jobId,
      attemptId: context.jobId,
      purpose: "User generation entitlement reservation",
      resourceRequest: [
        {
          kind: "QUOTA",
          quantity: 1,
          unit: "GENERATION_SLOT",
          scarcityUnits: 1,
          verificationRequired: true,
          paidRoute: false,
        },
      ],
      budgetEnvelope: {
        maxCostUsd: 0,
        maxCapacityUnits: 1,
        maxRetries: 0,
      },
      priority: "NORMAL",
      expiresAt: context.expiresAt,
      idempotencyKey:
        "quota:" + context.userId + ":" + context.jobId,
      scopeDigest: computeTreasuryExecutionScopeDigest({
        version: 1,
        kind: "QUOTA",
        missionId: context.missionId,
        jobId: context.jobId,
        floorId: "generation-admission",
        overseerCommandId: context.overseerCommandId,
        scopeFingerprint:
          context.userId +
          ":" +
          context.role +
          ":" +
          context.jobId,
        resourceId: accountId,
      }),
    });

    try {
      await projectQuotaReservation(
        context.userId,
        context.role,
        context.jobId,
      );
    } catch (error) {
      // Compatibility projection must never become an economic authority.
      console.warn(
        "[TreasuryQuotaAdmission] Legacy quota projection failed after Treasury admission:",
        error,
      );
    }

    return {
      quota: {
        ...quota,
        reserved: quota.reserved + 1,
        totalUsed: quota.totalUsed + 1,
        remaining: Number.isFinite(quota.remaining)
          ? Math.max(0, quota.remaining - 1)
          : Infinity,
      },
      reservation: response.reservation,
      permit: response.permit,
      unlimited: false,
    };
  }

  async releaseGenerationSlot(
    reservationId: string,
    userId: string,
    role: string,
    jobId: string,
  ): Promise<void> {
    await this.treasury.release(reservationId, "GENERATION_RELEASED");
    try {
      await projectQuotaRelease(userId, role, jobId);
    } catch (error) {
      console.warn(
        "[TreasuryQuotaAdmission] Legacy quota release projection failed:",
        error,
      );
    }
  }

  async settleGenerationSlot(
    reservationId: string,
    userId: string,
    role: string,
    jobId: string,
    evidenceId: string,
    verificationReceiptId: string,
  ): Promise<void> {
    await this.treasury.settle(reservationId, {
      reservationId,
      actualCostUsd: 0,
      actualCapacityUnits: 1,
      executionEvidenceId: evidenceId,
      verificationReceiptId,
      verified: true,
      measuredAt: new Date().toISOString(),
    });
    try {
      await projectQuotaSettlement(userId, role, jobId);
    } catch (error) {
      console.warn(
        "[TreasuryQuotaAdmission] Legacy quota settlement projection failed:",
        error,
      );
    }
  }
}

export async function projectQuotaReservation(
  userId: string,
  role: string,
  jobId: string,
): Promise<void> {
  const tier = resolveTreasuryEntitlementTier(role);
  if (tier === "ADMIN" || tier === "OWNER") return;
  const { periodKey } = getCalendarMonthBounds();
  const docId = tier === "PRO" ? userId + "_" + periodKey : userId;
  const ref = db.collection("quotas").doc(docId);
  await db.runTransaction(async (tx: any) => {
    const doc = await tx.get(ref);
    const data = doc.exists ? doc.data() || {} : {};
    const slots = { ...(data.reservedSlots || {}) };
    if (slots[jobId]) return;
    slots[jobId] = {
      jobId,
      reservedAt: new Date().toISOString(),
      source: "TREASURY",
    };
    tx.set(
      ref,
      {
        userId,
        tier,
        completed:
          typeof data.completed === "number" ? data.completed : 0,
        reservedSlots: slots,
        periodKey: tier === "PRO" ? periodKey : "lifetime",
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
  });
}

export async function projectQuotaRelease(
  userId: string,
  role: string,
  jobId: string,
): Promise<void> {
  const tier = resolveTier(role);
  if (tier === "ADMIN" || tier === "OWNER") return;
  const { periodKey } = getCalendarMonthBounds();
  const docId = tier === "PRO" ? userId + "_" + periodKey : userId;
  const ref = db.collection("quotas").doc(docId);
  await db.runTransaction(async (tx: any) => {
    const doc = await tx.get(ref);
    if (!doc.exists) return;
    const data = doc.data() || {};
    const slots = { ...(data.reservedSlots || {}) };
    if (!slots[jobId]) return;
    delete slots[jobId];
    tx.update(ref, {
      reservedSlots: slots,
      updatedAt: new Date().toISOString(),
    });
  });
}

export async function projectQuotaSettlement(
  userId: string,
  role: string,
  jobId: string,
): Promise<void> {
  const tier = resolveTier(role);
  if (tier === "ADMIN" || tier === "OWNER") return;
  const { periodKey } = getCalendarMonthBounds();
  const docId = tier === "PRO" ? userId + "_" + periodKey : userId;
  const ref = db.collection("quotas").doc(docId);
  await db.runTransaction(async (tx: any) => {
    const doc = await tx.get(ref);
    if (!doc.exists) return;
    const data = doc.data() || {};
    const slots = { ...(data.reservedSlots || {}) };
    if (!slots[jobId]) return;
    delete slots[jobId];
    const completed =
      typeof data.completed === "number" ? data.completed : 0;
    tx.update(ref, {
      reservedSlots: slots,
      completed: completed + 1,
      updatedAt: new Date().toISOString(),
    });
  });
}
