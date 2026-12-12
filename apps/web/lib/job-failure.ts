export type JobFailureClass = "none" | "retryable" | "duplicate_topic" | "non_retryable";

export function classifyJobFailure(input: {
  status?: string | null;
  detailedStatus?: string | null;
  error?: string | null;
}): JobFailureClass {
  const signals = [input.status, input.detailedStatus].map((value) =>
    String(value || "").toLowerCase(),
  );
  if (!signals.some((signal) => signal.includes("failed"))) return "none";

  const error = String(input.error || "");
  if (/rejected as duplicate/i.test(error)) return "duplicate_topic";
  if (/"retryable"\s*:\s*false/.test(error)) return "non_retryable";
  return "retryable";
}

export function canRetryJobFailure(failure: JobFailureClass): boolean {
  return failure === "retryable";
}
