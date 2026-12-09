export interface QuotaUiSnapshot {
  completed: number;
  limit: number | null;
  remaining: number | null;
  isUnlimited: boolean;
  isExceeded: boolean;
}

export interface QuotaUiState {
  isAdmin: boolean;
  isBasicUser: boolean;
  isQuotaExceeded: boolean;
  showBasicQuotaBadge: boolean;
}

/**
 * Computes UI quota display and lockout flags.
 * /api/user/quota serializes Infinity as null in JSON; null must never
 * evaluate `null <= 0` -> true for ADMIN/OWNER/unlimited accounts.
 */
export function computeQuotaUiState(
  userRole: string | undefined | null,
  quota: QuotaUiSnapshot | null,
): QuotaUiState {
  const normalizedRole = (userRole || "").toUpperCase();
  const isAdmin = ["ADMIN", "OWNER", "SUPERADMIN"].includes(normalizedRole);
  const isUnlimited = isAdmin || Boolean(quota?.isUnlimited);
  const isBasicUser = !isUnlimited;

  const isQuotaExceeded =
    isBasicUser &&
    quota !== null &&
    (quota.isExceeded ||
      (typeof quota.remaining === "number" && quota.remaining <= 0));

  const showBasicQuotaBadge =
    isBasicUser &&
    quota !== null &&
    typeof quota.remaining === "number" &&
    typeof quota.limit === "number";

  return {
    isAdmin,
    isBasicUser,
    isQuotaExceeded,
    showBasicQuotaBadge,
  };
}
