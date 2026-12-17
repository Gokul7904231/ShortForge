import { describe, expect, it } from "vitest";
import { canRetryJobFailure, classifyJobFailure } from "@/lib/job-failure";

describe("job failure classification", () => {
  it("recognises the F01 duplicate-topic rejection as non-retryable", () => {
    const error =
      'Autonomous DAG execution finished with status: FAILED — task_f01_strategy: F01_SERVICE_REJECTED: HTTP 400 from http://127.0.0.1:8101/v1/plan — {"detail":{"error":"Topic \'India Geography & Culture Quiz\' rejected as duplicate of memory record: \'India Geography & Culture Quiz\' (similarity: 1.00)","retryable":false}}';

    expect(classifyJobFailure({ status: "failed", error })).toBe("duplicate_topic");
    expect(canRetryJobFailure("duplicate_topic")).toBe(false);
  });

  it("treats an explicit retryable:false as non-retryable", () => {
    expect(classifyJobFailure({ status: "failed", error: '{"retryable":false}' })).toBe(
      "non_retryable",
    );
    expect(canRetryJobFailure("non_retryable")).toBe(false);
  });

  it("keeps ordinary failures retryable", () => {
    expect(classifyJobFailure({ status: "failed", error: "VOICE_PROVIDER_TIMEOUT" })).toBe(
      "retryable",
    );
    expect(canRetryJobFailure("retryable")).toBe(true);
  });

  it("reports no failure while the job is still running", () => {
    expect(classifyJobFailure({ status: "processing", error: "" })).toBe("none");
    expect(canRetryJobFailure("none")).toBe(false);
  });
});
