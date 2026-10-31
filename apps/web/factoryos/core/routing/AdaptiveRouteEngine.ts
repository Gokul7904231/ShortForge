/**
 * ShortForge / FactoryOS — Wave 8 Adaptive Route Engine
 *
 * Explains and computes the model/provider selection for a TaskProfile.
 *
 * This is NOT a second router. It is the decision function that
 * IntelligentRouter consults. IntelligentRouter remains the single routing
 * authority and the single execution path; Treasury remains the single
 * economic authority. This engine only ranks candidates that already exist.
 *
 * Decision order (hard constraints first, ranking last):
 *   1. privacy / external-provider rules
 *   2. permitted-provider allowlist
 *   3. mandatory capabilities
 *   4. qualification for the task category
 *   5. context window / output-token capacity
 *   6. provider & model health (circuit state)
 *   7. estimated cost vs remaining budget
 *   8. estimated latency vs deadline
 *   9. weighted ranking of survivors
 *  10. record the decision and every rejection
 *
 * Determinism: identical candidates + identical health snapshot + identical
 * profile produce an identical decision. Ties break on
 * (providerId, modelId) lexicographically so order never depends on
 * input order or Map iteration.
 */

import { canonicalJson, type TaskProfile } from "./TaskProfileContracts";
import type {
  CandidateRejection,
  EligibleCandidate,
  RejectionCode,
  RoutingDecisionRecord,
} from "./RoutingDecisionRecord";
import { ROUTING_POLICY_VERSION } from "./RoutingDecisionRecord";
import {
  isEligibleForProduction,
  type ModelQualificationRegistry,
} from "./ModelQualification";
import type { ProviderHealthLedger } from "./ProviderHealthLedger";
import type { AdaptiveRoutingPolicy } from "./RoutingPolicy";
import type { ModelCapability } from "./ModelRoutingContracts";

/** A routable model+provider pair with the metadata needed to judge it. */
export interface RouteCandidate {
  readonly providerId: string;
  readonly modelId: string;
  readonly isLocal: boolean;
  readonly isPaid: boolean;
  readonly capabilities: readonly ModelCapability[];
  readonly maxContextTokens: number;
  readonly supportsStructuredJson: boolean;
  /** USD per 1k tokens (input+output blended), descriptive only. */
  readonly costPer1kTokensUsd: number;
  /** Baseline latency in milliseconds when no health history exists. */
  readonly baselineLatencyMs: number;
  /** Whether the underlying provider endpoint is currently reachable. */
  readonly available: boolean;
  /** Historical quality for this task category, 0..100. */
  readonly historicalQuality?: number;
}

export interface RouteRequest {
  readonly profile: TaskProfile;
  readonly candidates: readonly RouteCandidate[];
  /** Estimated input tokens for the request. */
  readonly estimatedInputTokens: number;
  /** Remaining budget for the mission/task, in USD. May be Infinity. */
  readonly remainingBudgetUsd: number;
  readonly traceId?: string;
  readonly correlationId?: string;
  /** When true the decision is recorded but not executed (shadow mode). */
  readonly shadow?: boolean;
}

export interface RouteDecision {
  readonly record: RoutingDecisionRecord;
  readonly selected?: RouteCandidate;
  /** Eligible candidates in ranked order, best first. */
  readonly ranked: readonly RouteCandidate[];
}

function capabilityRequired(
  candidate: RouteCandidate,
  required: readonly ModelCapability[],
): ModelCapability | undefined {
  return required.find((cap) => !candidate.capabilities.includes(cap));
}

export class AdaptiveRouteEngine {
  constructor(
    private readonly qualification: ModelQualificationRegistry,
    private readonly health: ProviderHealthLedger,
    private readonly policy: AdaptiveRoutingPolicy,
  ) {}

  /**
   * Computes the routing decision. Pure with respect to its inputs and the
   * current health snapshot; never performs I/O and never spends money.
   */
  decide(request: RouteRequest, now = Date.now()): RouteDecision {
    const { profile, candidates } = request;
    const hard = profile.hard;
    const rejections: CandidateRejection[] = [];
    const survivors: Array<{ candidate: RouteCandidate; scored: EligibleCandidate }> = [];

    const requiredOutputTokens = profile.maxOutputTokens;

    for (const candidate of candidates) {
      const reject = (code: RejectionCode, reason: string) => {
        rejections.push({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          code,
          reason,
        });
      };

      // 1. Privacy / external-provider rules. RESTRICTED never leaves the host.
      const external = !candidate.isLocal;
      if (hard.dataClassification === "RESTRICTED" && external) {
        reject(
          "PRIVACY_RESTRICTED",
          "RESTRICTED data may not be sent to an external provider",
        );
        continue;
      }
      if (external && !hard.allowExternalProviders) {
        reject("EXTERNAL_PROVIDER_FORBIDDEN", "external providers are disabled for this task");
        continue;
      }

      // 2. Permitted-provider allowlist. Empty allowlist means external is
      // NOT pre-approved; local candidates remain permitted.
      if (external && hard.permittedProviders.length > 0) {
        if (!hard.permittedProviders.includes(candidate.providerId)) {
          reject(
            "PROVIDER_NOT_PERMITTED",
            `provider ${candidate.providerId} is not in the permitted allowlist`,
          );
          continue;
        }
      }

      // 3. Mandatory capabilities.
      const missing = capabilityRequired(candidate, hard.requiredCapabilities);
      if (missing) {
        reject("CAPABILITY_MISSING", `model does not declare capability ${missing}`);
        continue;
      }
      if (
        profile.outputFormat === "JSON" ||
        profile.outputFormat === "STRUCTURED" ||
        hard.requiredOutputSchema
      ) {
        if (!candidate.supportsStructuredJson) {
          reject(
            "CAPABILITY_MISSING",
            "task requires structured JSON output but the model does not support it",
          );
          continue;
        }
      }

      // 4. Qualification for this task category. UNKNOWN is not qualified.
      const qualification = this.qualification.getForCategory(
        candidate.providerId,
        candidate.modelId,
        profile.category,
      );
      if (!isEligibleForProduction(qualification.level, profile.criticality)) {
        if (qualification.level === "PROVISIONAL") {
          reject(
            "PROVISIONALLY_QUALIFIED_FOR_CRITICAL_TASK",
            `model is only PROVISIONAL for ${profile.category} but task criticality is ${profile.criticality}`,
          );
        } else {
          reject(
            "NOT_QUALIFIED",
            `qualification for ${profile.category} is ${qualification.level}`,
          );
        }
        continue;
      }

      // 5. Capacity.
      if (candidate.maxContextTokens < profile.minContextTokens) {
        reject(
          "CONTEXT_WINDOW_TOO_SMALL",
          `context window ${candidate.maxContextTokens} < required ${profile.minContextTokens}`,
        );
        continue;
      }
      const totalTokens = request.estimatedInputTokens + requiredOutputTokens;
      if (totalTokens > hard.maxTotalTokens) {
        reject(
          "TOTAL_TOKEN_LIMIT_EXCEEDED",
          `estimated total tokens ${totalTokens} exceed task ceiling ${hard.maxTotalTokens}`,
        );
        continue;
      }

      // 6. Availability + health.
      if (!candidate.available) {
        reject("MODEL_UNAVAILABLE", "model is not currently available");
        continue;
      }
      const healthState = this.health.selectionState(
        candidate.providerId,
        candidate.modelId,
        now,
      );
      if (!healthState.eligible) {
        reject(
          healthState.circuitState === "OPEN" ? "CIRCUIT_OPEN" : "PROVIDER_UNHEALTHY",
          healthState.reason ?? "provider is not healthy",
        );
        continue;
      }

      // 7. Cost vs remaining budget.
      const estimatedCostUsd =
        (totalTokens / 1000) * Math.max(0, candidate.costPer1kTokensUsd);
      if (estimatedCostUsd > hard.maxCostUsd) {
        reject(
          "COST_EXCEEDS_BUDGET",
          `estimated cost $${estimatedCostUsd.toFixed(6)} exceeds task ceiling $${hard.maxCostUsd.toFixed(6)}`,
        );
        continue;
      }
      if (estimatedCostUsd > request.remainingBudgetUsd) {
        reject(
          "COST_EXCEEDS_BUDGET",
          `estimated cost $${estimatedCostUsd.toFixed(6)} exceeds remaining budget $${request.remainingBudgetUsd.toFixed(6)}`,
        );
        continue;
      }

      // 8. Latency vs deadline.
      const estimatedLatencyMs = Math.max(
        candidate.baselineLatencyMs,
        healthState.reliabilityScore > 0
          ? candidate.baselineLatencyMs
          : candidate.baselineLatencyMs,
      );
      if (estimatedLatencyMs > hard.deadlineMs) {
        reject(
          "LATENCY_EXCEEDS_DEADLINE",
          `estimated latency ${estimatedLatencyMs}ms exceeds deadline ${hard.deadlineMs}ms`,
        );
        continue;
      }

      // 9. Score.
      const score = this.score(
        candidate,
        qualification.level === "QUALIFIED" ? 1 : 0.6,
        healthState.reliabilityScore,
        estimatedCostUsd,
        estimatedLatencyMs,
        request,
      );

      survivors.push({
        candidate,
        scored: {
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          isLocal: candidate.isLocal,
          qualificationLevel: qualification.level,
          estimatedCostUsd,
          estimatedLatencyMs,
          qualityScore: this.qualityScore(candidate),
          reliabilityScore: healthState.reliabilityScore,
          score,
        },
      });
    }

    // Deterministic ranking: score desc, then providerId/modelId asc.
    const rankedEntries = [...survivors].sort((a, b) => {
      if (b.scored.score !== a.scored.score) {
        return b.scored.score - a.scored.score;
      }
      const providerCompare = a.scored.providerId.localeCompare(b.scored.providerId);
      if (providerCompare !== 0) return providerCompare;
      return a.scored.modelId.localeCompare(b.scored.modelId);
    });

    const selected = rankedEntries[0]?.candidate;
    const eligibleCandidates = rankedEntries.map((entry) => entry.scored);

    // Everything that survived was also a "lower ranked" rejection for the
    // explanation trail, except the winner.
    for (const entry of rankedEntries.slice(1)) {
      rejections.push({
        providerId: entry.scored.providerId,
        modelId: entry.scored.modelId,
        code: "LOWER_RANKED",
        reason: `eligible but scored ${entry.scored.score.toFixed(3)} below a better candidate`,
      });
    }

    const decisionId = `rte_${hashShort({
      taskId: profile.taskId,
      category: profile.category,
      effort: profile.effort,
      weights: this.policy.weights,
      policyVersion: this.policy.policyVersion,
    })}`;

    const record: RoutingDecisionRecord = {
      decisionId,
      taskId: profile.taskId,
      category: profile.category,
      criticality: profile.criticality,
      pattern: this.selectPattern(profile),
      effort: profile.effort,
      selectedProviderId: selected?.providerId ?? null,
      selectedModelId: selected?.modelId ?? null,
      selectedIsLocal: selected?.isLocal ?? false,
      eligibleCandidates,
      rejections,
      rationale: selected
        ? this.rationale(selected, eligibleCandidates, rejections)
        : "No candidate satisfied every hard constraint. Routing is blocked.",
      budgetUsd: hard.maxCostUsd,
      estimatedCostUsd: rankedEntries[0]?.scored.estimatedCostUsd ?? 0,
      deadlineMs: hard.deadlineMs,
      selectedAt: new Date(now).toISOString(),
      policyVersion: this.policy.policyVersion || ROUTING_POLICY_VERSION,
      traceId: request.traceId,
      correlationId: request.correlationId,
      shadow: request.shadow ?? false,
    };

    return {
      record,
      selected,
      ranked: rankedEntries.map((entry) => entry.candidate),
    };
  }

  /**
   * The execution pattern this profile resolves to. Hard constraint first:
   * `patternEligibility` is a whitelist. The effort profile narrows it further.
   */
  selectPattern(profile: TaskProfile): RoutingDecisionRecord["pattern"] {
    const effort = this.policy.effortProfiles[profile.effort];
    const categoryDefault =
      this.policy.defaultPatternByCategory[profile.category] ?? "SINGLE";

    const allowed = profile.patternEligibility;
    // CRITIQUE always requires parallel execution, regardless of eligibility.
    const critiqueAllowed =
      allowed.includes("CRITIQUE") && profile.allowParallelExecution;

    if (allowed.length > 0) {
      // Prefer CRITIQUE only if parallel execution is enabled.
      if (critiqueAllowed) {
        return "CRITIQUE";
      }
      if (allowed.includes("CASCADE")) {
        return "CASCADE";
      }
      // If CRITIQUE was requested but parallel is disabled, downgrade to CASCADE
      // only if it's in the eligibility list. Otherwise pick the effort default
      // or an allowed alternative.
      if (profile.patternEligibility.includes("CRITIQUE")) {
        const nonCritiqueAllowed = allowed.filter((p) => p !== "CRITIQUE");
        if (nonCritiqueAllowed.includes("CASCADE")) {
          return "CASCADE";
        }
        if (nonCritiqueAllowed.length > 0) {
          return nonCritiqueAllowed[0] as RoutingDecisionRecord["pattern"];
        }
        return "CASCADE";
      }
      if (allowed.includes(categoryDefault)) {
        return categoryDefault;
      }
      return allowed[0] as RoutingDecisionRecord["pattern"];
    }

    // No explicit eligibility: CRITIQUE requires parallel execution, which
    // must be opted into.
    if (effort.preferredPattern === "CRITIQUE" && !profile.allowParallelExecution) {
      return "CASCADE";
    }
    return effort.preferredPattern;
  }

  private qualityScore(candidate: RouteCandidate): number {
    if (typeof candidate.historicalQuality === "number") {
      return Math.max(0, Math.min(100, candidate.historicalQuality));
    }
    return 50;
  }

  private score(
    candidate: RouteCandidate,
    qualificationScore: number,
    reliabilityScore: number,
    estimatedCostUsd: number,
    estimatedLatencyMs: number,
    request: RouteRequest,
  ): number {
    const weights = this.policy.weights;
    const quality = (this.qualityScore(candidate) / 100) * qualificationScore;

    // Cost: cheaper is better; normalise against the task ceiling.
    const costCeiling = Math.max(request.profile.hard.maxCostUsd, 0.000001);
    const costScore = Math.max(0, 1 - estimatedCostUsd / costCeiling);

    // Latency: faster is better; normalise against the deadline.
    const deadline = Math.max(request.profile.hard.deadlineMs, 1);
    const latencyScore = Math.max(0, 1 - estimatedLatencyMs / deadline);

    const soft = request.profile.soft;
    let localityScore = candidate.isLocal ? 1 : 0;
    if (!soft.preferLocal && !candidate.isLocal) {
      localityScore = 0.5;
    }
    if (candidate.isLocal && !soft.preferLocal && !this.localPreferred(request)) {
      localityScore = 0.5;
    }

    // Soft preferences adjust the score but never reject.
    let preferenceBonus = 0;
    if (soft.preferredProviders.includes(candidate.providerId)) preferenceBonus += 0.1;
    if (soft.preferredModels.includes(candidate.modelId)) preferenceBonus += 0.1;
    if (
      soft.preferredQualityScore !== undefined &&
      this.qualityScore(candidate) >= soft.preferredQualityScore
    ) {
      preferenceBonus += 0.05;
    }

    const weighted =
      quality * weights.quality +
      reliabilityScore * weights.reliability +
      latencyScore * weights.latency +
      costScore * weights.cost +
      localityScore * weights.locality;

    return weighted + preferenceBonus;
  }

  private localPreferred(request: RouteRequest): boolean {
    if (!this.policy.localFirst.enabled) return false;
    return (
      this.policy.localFirst.localPreferredCategories.includes(
        request.profile.category,
      ) || request.profile.soft.preferLocal
    );
  }

  private rationale(
    selected: RouteCandidate,
    eligible: readonly EligibleCandidate[],
    rejections: readonly CandidateRejection[],
  ): string {
    const alternatives = eligible.length - 1;
    const rejectionSummary =
      rejections.length === 0
        ? "no candidates were rejected"
        : `${rejections.length} candidate(s) rejected before ranking`;
    return (
      `Selected ${selected.providerId}:${selected.modelId}` +
      `${selected.isLocal ? " (local)" : " (external)"} ` +
      `as the highest-scoring candidate among ${eligible.length} eligible ` +
      `candidate(s) (${alternatives} lower-ranked alternative(s)); ${rejectionSummary}.`
    );
  }
}

function hashShort(value: unknown): string {
  // FNV-1a over canonical JSON: deterministic across processes, no crypto dep.
  const text = canonicalJson(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
