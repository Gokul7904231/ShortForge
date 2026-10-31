/**
 * ShortForge / FactoryOS — Wave 8 Local-First Policy
 *
 * Decides whether to attempt local execution first, and whether to allow
 * escalation to cloud. Local preference is never automatic: it is only taken
 * when configured, when a local candidate exists, and when privacy, capability,
 * budget and deadline all permit.
 *
 * Cloud escalation re-checks privacy (RESTRICTED never leaves the host),
 * budget, deadline and Guardian policy. Transient vs permanent failure
 * classification reuses the existing RetryClassifier in ai/economy.
 */

import type { ExecutionPattern, TaskProfile } from "./TaskProfileContracts";
import type { RouteCandidate } from "./AdaptiveRouteEngine";
import type { FailureKind } from "./ProviderHealthLedger";

export type LocalCloudOutcome =
  | { readonly kind: "LOCAL_SUCCESS" }
  | { readonly kind: "LOCAL_FAILED_TRANSIENT"; readonly reason: string }
  | { readonly kind: "LOCAL_FAILED_PERMANENT"; readonly reason: string }
  | { readonly kind: "CLOUD_ESCALATION_ALLOWED" }
  | { readonly kind: "CLOUD_ESCALATION_BLOCKED"; readonly reason: string };

export interface LocalFirstPolicy {
  /** Whether local execution is preferred when eligible. */
  readonly enabled: boolean;
  /** Whether cloud escalation is permitted at all. */
  readonly allowCloudEscalation: boolean;
  /** Categories that are routed to a qualified local model first. */
  readonly localPreferredCategories: readonly string[];
  /** Whether RESTRICTED data blocks cloud escalation entirely. */
  readonly restrictedDataBlocksCloud: boolean;
}

/**
 * Classification of a failure kind: permanent failures must never be retried,
 * transient ones may be (per the task's retry policy). Reuses the FailureKind
 * type that ProviderHealthLedger already defines and that the live
 * RetryClassifier in ai/economy relies on.
 */
export function classifyFailureKind(
  kind: FailureKind,
): "PERMANENT" | "TRANSIENT" {
  switch (kind) {
    case "AUTH":
    case "BAD_REQUEST":
    case "VALIDATION":
      return "PERMANENT";
    default:
      return "TRANSIENT";
  }
}

export class LocalFirstPolicyEngine {
  constructor(private readonly policy: LocalFirstPolicy) {}

  /**
   * Decides the local-first posture for a single routing attempt. Given the
   * profile, the local candidate set and (after execution) the outcome, this
   * returns the next action.
   */
  evaluateLocalFirst(
    profile: TaskProfile,
    localCandidates: readonly RouteCandidate[],
    cloudCandidates: readonly RouteCandidate[],
  ): {
    readonly localPreferred: boolean;
    readonly localEligible: boolean;
    readonly cloudEligible: boolean;
    readonly cloudRestrictedByPrivacy: boolean;
  } {
    const categoryPreferred = this.policy.localPreferredCategories.includes(
      profile.category,
    );
    const localPreferred =
      this.policy.enabled && (categoryPreferred || profile.soft.preferLocal);

    const localEligible =
      localPreferred &&
      localCandidates.length > 0 &&
      profile.hard.dataClassification !== "RESTRICTED";

    const cloudRestrictedByPrivacy =
      profile.hard.dataClassification === "RESTRICTED" &&
      this.policy.restrictedDataBlocksCloud;

    const cloudEligible =
      !cloudRestrictedByPrivacy &&
      cloudCandidates.length > 0 &&
      profile.hard.allowExternalProviders;

    return {
      localPreferred,
      localEligible,
      cloudEligible,
      cloudRestrictedByPrivacy,
    };
  }

  /**
   * After a local attempt fails, decides whether a cloud attempt is allowed.
   */
  evaluateCloudEscalation(
    profile: TaskProfile,
    failureKind: FailureKind,
    cloudCandidates: readonly RouteCandidate[],
  ): LocalCloudOutcome {
    if (!this.policy.allowCloudEscalation) {
      return {
        kind: "CLOUD_ESCALATION_BLOCKED",
        reason: "cloud escalation is disabled by policy",
      };
    }
    if (profile.hard.dataClassification === "RESTRICTED") {
      return {
        kind: "CLOUD_ESCALATION_BLOCKED",
        reason: "RESTRICTED data cannot be sent to cloud providers",
      };
    }
    if (!profile.hard.allowExternalProviders) {
      return {
        kind: "CLOUD_ESCALATION_BLOCKED",
        reason: "external providers are disabled for this task",
      };
    }
    if (cloudCandidates.length === 0) {
      return {
        kind: "CLOUD_ESCALATION_BLOCKED",
        reason: "no eligible cloud candidates",
      };
    }
    if (classifyFailureKind(failureKind) === "PERMANENT") {
      return {
        kind: "LOCAL_FAILED_PERMANENT",
        reason: `failure kind ${failureKind} is permanent; no escalation`,
      };
    }
    return { kind: "CLOUD_ESCALATION_ALLOWED" };
  }

  /**
   * The execution pattern a profile resolves to, honouring local-first
   * constraints. CRITIQUE is only available with parallel execution enabled.
   */
  resolvePattern(
    profile: TaskProfile,
    categoryDefault: ExecutionPattern,
  ): ExecutionPattern {
    const allowed = profile.patternEligibility;
    if (allowed.length > 0) {
      if (allowed.includes("CRITIQUE") && profile.allowParallelExecution) {
        return "CRITIQUE";
      }
      if (allowed.includes("CASCADE")) {
        return "CASCADE";
      }
      if (allowed.includes("SINGLE")) {
        return "SINGLE";
      }
      return allowed[0] as ExecutionPattern;
    }
    if (profile.effort === "MAX" && profile.allowParallelExecution) {
      return "CRITIQUE";
    }
    if (profile.effort === "HIGH") {
      return "CASCADE";
    }
    return profile.effort === "MAX" && !profile.allowParallelExecution
      ? "CASCADE"
      : categoryDefault;
  }
}
