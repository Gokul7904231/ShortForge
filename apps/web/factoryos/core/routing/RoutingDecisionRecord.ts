/**
 * ShortForge / FactoryOS — Wave 8 Routing Decision Record
 *
 * An inspectable, replayable record of one routing decision. It contains the
 * decision, the alternatives, and the reason each alternative was rejected.
 *
 * It deliberately contains NO prompt text, NO output text, NO API keys and NO
 * user content. `sanitizeDecisionRecord` is the single choke point that
 * enforces that, so a future field addition cannot silently leak content.
 */

import type {
  EffortProfile,
  ExecutionPattern,
  TaskCategory,
  TaskCriticality,
} from "./TaskProfileContracts";
import type { QualificationLevel } from "./ModelQualification";

export type RejectionCode =
  | "PRIVACY_RESTRICTED"
  | "EXTERNAL_PROVIDER_FORBIDDEN"
  | "PROVIDER_NOT_PERMITTED"
  | "CAPABILITY_MISSING"
  | "NOT_QUALIFIED"
  | "PROVISIONALLY_QUALIFIED_FOR_CRITICAL_TASK"
  | "CONTEXT_WINDOW_TOO_SMALL"
  | "OUTPUT_TOKEN_LIMIT_EXCEEDED"
  | "TOTAL_TOKEN_LIMIT_EXCEEDED"
  | "CIRCUIT_OPEN"
  | "PROVIDER_UNHEALTHY"
  | "COST_EXCEEDS_BUDGET"
  | "LATENCY_EXCEEDS_DEADLINE"
  | "MODEL_UNAVAILABLE"
  | "QUALITY_TIER_UNSUPPORTED"
  | "LOWER_RANKED";

export interface CandidateRejection {
  readonly providerId: string;
  readonly modelId: string;
  readonly code: RejectionCode;
  readonly reason: string;
}

export interface EligibleCandidate {
  readonly providerId: string;
  readonly modelId: string;
  readonly isLocal: boolean;
  readonly qualificationLevel: QualificationLevel;
  readonly estimatedCostUsd: number;
  readonly estimatedLatencyMs: number;
  readonly qualityScore: number;
  readonly reliabilityScore: number;
  readonly score: number;
}

export interface RoutingDecisionRecord {
  readonly decisionId: string;
  readonly taskId: string;
  readonly category: TaskCategory;
  readonly criticality: TaskCriticality;
  readonly pattern: ExecutionPattern;
  readonly effort: EffortProfile;
  readonly selectedProviderId: string | null;
  readonly selectedModelId: string | null;
  readonly selectedIsLocal: boolean;
  readonly eligibleCandidates: readonly EligibleCandidate[];
  readonly rejections: readonly CandidateRejection[];
  readonly rationale: string;
  readonly budgetUsd: number;
  readonly estimatedCostUsd: number;
  readonly deadlineMs: number;
  readonly selectedAt: string;
  readonly policyVersion: string;
  readonly traceId?: string;
  readonly correlationId?: string;
  /** True when this record describes a shadow comparison, not a real execution. */
  readonly shadow: boolean;
}

export const ROUTING_POLICY_VERSION = "wave8-adaptive-routing:v1";

/**
 * The only fields allowed to leave the routing layer. Anything not listed here
 * is dropped. This is the guard against prompt/secret leakage in decision
 * records and outcome stores.
 */
const ALLOWED_DECISION_FIELDS: readonly (keyof RoutingDecisionRecord)[] = [
  "decisionId",
  "taskId",
  "category",
  "criticality",
  "pattern",
  "effort",
  "selectedProviderId",
  "selectedModelId",
  "selectedIsLocal",
  "eligibleCandidates",
  "rejections",
  "rationale",
  "budgetUsd",
  "estimatedCostUsd",
  "deadlineMs",
  "selectedAt",
  "policyVersion",
  "traceId",
  "correlationId",
  "shadow",
];

const ALLOWED_CANDIDATE_FIELDS: readonly (keyof EligibleCandidate)[] = [
  "providerId",
  "modelId",
  "isLocal",
  "qualificationLevel",
  "estimatedCostUsd",
  "estimatedLatencyMs",
  "qualityScore",
  "reliabilityScore",
  "score",
];

const ALLOWED_REJECTION_FIELDS: readonly (keyof CandidateRejection)[] = [
  "providerId",
  "modelId",
  "code",
  "reason",
];

function pick<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) {
    if (source[key] !== undefined) {
      out[key] = source[key];
    }
  }
  return out;
}

/**
 * Strips everything that is not explicitly allowed. Applied to every decision
 * record before it is stored, logged or exported.
 */
export function sanitizeDecisionRecord(
  record: RoutingDecisionRecord,
): RoutingDecisionRecord {
  const safe = pick(record, ALLOWED_DECISION_FIELDS);
  return {
    ...safe,
    eligibleCandidates: (record.eligibleCandidates ?? []).map((candidate) =>
      pick(candidate, ALLOWED_CANDIDATE_FIELDS),
    ),
    rejections: (record.rejections ?? []).map((rejection) =>
      pick(rejection, ALLOWED_REJECTION_FIELDS),
    ),
  };
}
