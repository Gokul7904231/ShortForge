/**
 * OpenTDB (Open Trivia Database) quiz provider — deterministic, zero LLM.
 *
 * Questions are fetched from https://opentdb.com and cached in-process by query
 * key. OpenTDB content is CC BY-SA 4.0: attribution is mandatory, and whether
 * redistribution/share-alike obligations attach to our output is an OPEN
 * LICENSING QUESTION — do not assume it is clearance. Every batch carries a
 * real sha256 of its normalised payload.
 */
import { createHash } from "node:crypto";

export const OPENTDB_LICENSE = "CC-BY-SA-4.0";
export const OPENTDB_ATTRIBUTION =
  "Quiz questions from the Open Trivia Database (OpenTDB), https://opentdb.com — " +
  "licensed CC BY-SA 4.0. Attribution required. Share-alike/redistribution " +
  "obligations are an OPEN LICENSING QUESTION (not assumed).";

export interface QuizQuestion {
  category: string;
  difficulty: string;
  question: string;
  correctAnswer: string;
  incorrectAnswers: string[];
}

export interface QuizBatch {
  questions: QuizQuestion[];
  license: typeof OPENTDB_LICENSE;
  attribution: string;
  sha256: string;
  record: { source: string; license: string; attribution: string; sha256: string };
}

export interface OpenTDBOptions {
  category?: number;
  difficulty?: "easy" | "medium" | "hard";
}

function decode(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export class OpenTDBProvider {
  id = "opentdb";
  private readonly cache = new Map<string, QuizBatch>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private cacheKey(count: number, opts: OpenTDBOptions): string {
    return `${count}|${opts.category ?? ""}|${opts.difficulty ?? ""}`;
  }

  async fetchQuestions(count = 5, opts: OpenTDBOptions = {}): Promise<QuizBatch> {
    const key = this.cacheKey(count, opts);
    const cached = this.cache.get(key);
    if (cached) return cached;

    const url = new URL("https://opentdb.com/api.php");
    url.searchParams.set("amount", String(count));
    url.searchParams.set("type", "multiple");
    url.searchParams.set("encode", "url3986");
    if (opts.category !== undefined) url.searchParams.set("category", String(opts.category));
    if (opts.difficulty) url.searchParams.set("difficulty", opts.difficulty);

    const res = await this.fetchImpl(url.toString());
    if (!res.ok) throw new Error(`OpenTDB HTTP ${res.status}`);
    const data = (await res.json()) as { response_code?: number; results?: any[] };
    if (data?.response_code !== 0) {
      throw new Error(`OpenTDB response_code ${data?.response_code}`);
    }
    const questions: QuizQuestion[] = (data.results || []).map((row: any) => ({
      category: decode(row.category),
      difficulty: decode(row.difficulty),
      question: decode(row.question),
      correctAnswer: decode(row.correct_answer),
      incorrectAnswers: (row.incorrect_answers || []).map(decode),
    }));
    const quantsha256 = createHash("sha256").update(JSON.stringify(questions)).digest("hex");
    const batch: QuizBatch = {
      questions,
      license: OPENTDB_LICENSE,
      attribution: OPENTDB_ATTRIBUTION,
      sha256: quantsha256,
      record: {
        source: "opentdb",
        license: OPENTDB_LICENSE,
        attribution: OPENTDB_ATTRIBUTION,
        sha256: quantsha256,
      },
    };
    this.cache.set(key, batch);
    return batch;
  }
}