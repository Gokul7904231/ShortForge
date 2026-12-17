import { describe, expect, it, vi } from "vitest";
import {
  OPENTDB_ATTRIBUTION,
  OPENTDB_LICENSE,
  OpenTDBProvider,
} from "@/lib/visual-assets/opentdb";

function okJson(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE = {
  response_code: 0,
  results: [
    {
      category: "Science%3A%20Computers",
      difficulty: "easy",
      question: "What%20is%202%2B2%3F",
      correct_answer: "4",
      incorrect_answers: ["3", "5", "6"],
    },
  ],
};

describe("OpenTDB quiz provider (deterministic, zero LLM)", () => {
  it("decodes questions and records CC BY-SA attribution + sha256", async () => {
    const fetchMock = vi.fn(async () => okJson(SAMPLE));
    const provider = new OpenTDBProvider(fetchMock as unknown as typeof fetch);
    const batch = await provider.fetchQuestions(1);
    expect(batch.questions[0].question).toBe("What is 2+2?");
    expect(batch.questions[0].category).toBe("Science: Computers");
    expect(batch.questions[0].correctAnswer).toBe("4");
    expect(batch.license).toBe(OPENTDB_LICENSE);
    expect(batch.record.license).toBe("CC-BY-SA-4.0");
    expect(batch.record.attribution).toBe(OPENTDB_ATTRIBUTION);
    expect(batch.record.attribution).toMatch(/OPEN LICENSING QUESTION/);
    expect(batch.record.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("caches results by query key (no refetch)", async () => {
    const fetchMock = vi.fn(async () => okJson(SAMPLE));
    const provider = new OpenTDBProvider(fetchMock as unknown as typeof fetch);
    await provider.fetchQuestions(3, { difficulty: "easy" });
    await provider.fetchQuestions(3, { difficulty: "easy" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A different key does refetch.
    await provider.fetchQuestions(3, { difficulty: "hard" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails closed on a non-zero response_code", async () => {
    const fetchMock = vi.fn(async () => okJson({ response_code: 1, results: [] }));
    const provider = new OpenTDBProvider(fetchMock as unknown as typeof fetch);
    await expect(provider.fetchQuestions(1)).rejects.toThrow(/response_code/);
  });

  it("fails on HTTP error", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 500 }));
    const provider = new OpenTDBProvider(fetchMock as unknown as typeof fetch);
    await expect(provider.fetchQuestions(1)).rejects.toThrow(/HTTP 500/);
  });
});