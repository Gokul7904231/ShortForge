import { describe, expect, it } from "vitest";
import { resolveTopicDedupe } from "@/lib/topic-dedupe";

describe("topic dedupe policy", () => {
  it("allows regenerable quiz content to reuse a planned topic", () => {
    expect(resolveTopicDedupe("QUIZ_SHORTS")).toBe("allow");
    expect(resolveTopicDedupe("EDUCATION_SHORTS")).toBe("allow");
  });

  it("keeps strict dedupe for documentary missions", () => {
    expect(resolveTopicDedupe("HISTORY_SHORTS")).toBe("strict");
    expect(resolveTopicDedupe(undefined)).toBe("strict");
  });

  it("honours an explicit mission-spec override in both directions", () => {
    expect(resolveTopicDedupe("QUIZ_SHORTS", "strict")).toBe("strict");
    expect(resolveTopicDedupe("HISTORY_SHORTS", "allow")).toBe("allow");
  });

  it("ignores an unrecognised override value", () => {
    expect(resolveTopicDedupe("HISTORY_SHORTS", "sometimes")).toBe("strict");
  });
});
