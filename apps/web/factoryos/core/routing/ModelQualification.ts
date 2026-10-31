/**
 * ShortForge / FactoryOS — Wave 8 Model Qualification Registry
 *
 * Per-model, per-task-category qualification. A model that has not been
 * qualified for a task category is UNKNOWN, and UNKNOWN is not qualified.
 * Qualification is never inferred from a model name, a provider being online,
 * or the existence of a benchmark entry.
 *
 * This is a MODEL registry, distinct from:
 *   - factoryos/core/fabric/contracts/ProviderQualificationMatrix.ts (compute
 *     and render providers, L1..L8), and
 *   - factoryos/core/integrations/external/* (external API surfaces).
 *
 * It is also distinct from capability metadata: capability says a model CAN do
 * something; qualification says it has been EVIDENCED to do it for this task.
 */

import type { TaskCategory } from "./TaskProfileContracts";

export type QualificationLevel =
  /** Evidenced to meet the task's acceptance contract. */
  | "QUALIFIED"
  /** Evidenced partially; eligible only for non-critical tasks. */
  | "PROVISIONAL"
  /** Explicitly evidenced as unsuitable for this task. */
  | "UNQUALIFIED"
  /** No qualification evidence exists. NOT eligible for production routes. */
  | "UNKNOWN";

export interface QualificationEvidence {
  /** What the evidence was (benchmark run, eval suite, manual review...). */
  readonly kind: string;
  /** Where the evidence lives (report path, test name, evidence id). */
  readonly reference: string;
  /** Measured score, when the evidence produced one. */
  readonly score?: number;
  readonly observedAt: string;
}

export interface ModelTaskQualification {
  readonly level: QualificationLevel;
  readonly evidence: readonly QualificationEvidence[];
  readonly evaluatedAt: string;
  /** Policy version that produced this judgement. */
  readonly policyVersion: string;
}

export interface ModelQualificationRecord {
  readonly providerId: string;
  readonly modelId: string;
  /** Task category -> qualification. Absent means UNKNOWN. */
  readonly categories: Readonly<Record<string, ModelTaskQualification>>;
}

export type QualificationSeed = Record<string, Record<string, QualificationLevel>>;

export const QUALIFICATION_POLICY_VERSION = "model-qualification:v1";

/**
 * Levels that make a model eligible for a production route, given the task
 * criticality. PROVISIONAL is only eligible for non-critical tasks.
 */
export function isEligibleForProduction(
  level: QualificationLevel,
  criticality: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
): boolean {
  if (level === "QUALIFIED") return true;
  if (level === "PROVISIONAL") {
    return criticality === "LOW" || criticality === "MEDIUM";
  }
  return false;
}

export class ModelQualificationRegistry {
  private readonly records = new Map<string, ModelQualificationRecord>();

  private static key(providerId: string, modelId: string): string {
    return `${providerId}:${modelId}`;
  }

  register(record: ModelQualificationRecord): void {
    this.records.set(
      ModelQualificationRegistry.key(record.providerId, record.modelId),
      {
        ...record,
        categories: { ...record.categories },
      },
    );
  }

  get(
    providerId: string,
    modelId: string,
  ): ModelQualificationRecord | undefined {
    return this.records.get(
      ModelQualificationRegistry.key(providerId, modelId),
    );
  }

  /**
   * Returns the qualification for one task category. A model with no record,
   * or with no entry for the category, is UNKNOWN with no evidence.
   */
  getForCategory(
    providerId: string,
    modelId: string,
    category: TaskCategory,
  ): ModelTaskQualification {
    const record = this.get(providerId, modelId);
    const found = record?.categories[category];
    if (!found) {
      return {
        level: "UNKNOWN",
        evidence: [],
        evaluatedAt: new Date(0).toISOString(),
        policyVersion: QUALIFICATION_POLICY_VERSION,
      };
    }
    return found;
  }

  /**
   * Applies a seed map of provider:model -> category -> level. Used to load
   * the checked-in qualification file. Levels without evidence are still
   * recorded so that the decision record can explain the rejection.
   */
  applySeed(seed: QualificationSeed, evaluatedAt = new Date().toISOString()): void {
    for (const [compositeKey, categories] of Object.entries(seed)) {
      const separator = compositeKey.indexOf(":");
      if (separator <= 0) {
        throw new Error(
          `[ModelQualification] Invalid seed key "${compositeKey}"; expected provider:model`,
        );
      }
      const providerId = compositeKey.slice(0, separator);
      const modelId = compositeKey.slice(separator + 1);
      const existing = this.get(providerId, modelId);

      const merged: Record<string, ModelTaskQualification> = {
        ...(existing?.categories ?? {}),
      };
      for (const [category, level] of Object.entries(categories)) {
        merged[category] = {
          level,
          evidence: [
            {
              kind: "SEED_DECLARATION",
              reference: "config/model-qualification.json",
              observedAt: evaluatedAt,
            },
          ],
          evaluatedAt,
          policyVersion: QUALIFICATION_POLICY_VERSION,
        };
      }

      this.register({
        providerId,
        modelId,
        categories: merged,
      });
    }
  }

  list(): ModelQualificationRecord[] {
    return [...this.records.values()];
  }

  clear(): void {
    this.records.clear();
  }
}
