import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenTDBProvider } from "@/lib/visual-assets/opentdb";
import { resolveFlagAsset } from "@/lib/visual-assets/flagIcons";
import { WikimediaProvider } from "@/lib/visual-assets/ProviderFramework";
import { materializeAsset } from "@/lib/visual-assets/assetIntegrity";

/**
 * Terminal fallback: quiz (OpenTDB), guess-flag (vendored flag-icons) and
 * guess-logo (Wikimedia) must all resolve deterministically with ZERO LLM calls.
 * "Zero LLM" is proven by recording every network URL and asserting none is an
 * LLM endpoint.
 */
const seenUrls: string[] = [];

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input.toString();
  seenUrls.push(url);
  if (url.includes("opentdb.com")) {
    return json({
      response_code: 0,
      results: [
        {
          category: "Geography",
          difficulty: "easy",
          question: "Which%20country%20has%20the%20most%20people%3F",
          correct_answer: "India",
          incorrect_answers: ["China", "USA", "Brazil"],
        },
      ],
    });
  }
  if (url.includes("commons.wikimedia.org") && url.includes("api.php")) {
    return json({
      query: {
        pages: {
          "1": {
            pageid: 1,
            title: "File:Example logo.svg",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/example-logo.png",
                descriptionurl: "https://commons.wikimedia.org/wiki/File:Example_logo.svg",
                width: 512,
                height: 512,
                extmetadata: {
                  Artist: { value: "Ada" },
                  LicenseShortName: { value: "CC0" },
                  ImageDescription: { value: "Example logo" },
                },
              },
            ],
          },
        },
      },
    });
  }
  if (url.includes("upload.wikimedia.org")) {
    return new Response(Buffer.from("logo-bytes"), { status: 200 });
  }
  return new Response("not found", { status: 404 });
});

afterEach(() => {
  seenUrls.length = 0;
  vi.unstubAllGlobals();
});

describe("zero-LLM terminal fallback render inputs", () => {
  it("resolves quiz + flag + logo with no LLM endpoint contacted", async () => {
    vi.stubGlobal("fetch", fetchMock);

    // guess-quiz: OpenTDB
    const quiz = await new OpenTDBProvider(fetchMock as unknown as typeof fetch).fetchQuestions(1);
    expect(quiz.questions[0].question).toBe("Which country has the most people?");
    expect(quiz.record.license).toBe("CC-BY-SA-4.0");

    // guess-flag: fully local, deterministic, no network at all
    const flag = resolveFlagAsset("br");
    expect(flag.source).toBe("flag-icons");
    expect(flag.sha256).toMatch(/^[a-f0-9]{64}$/);

    // guess-logo: Wikimedia (asset source, not an LLM)
    const [logo] = await new WikimediaProvider().search("example logo", 1);
    const materialized = await materializeAsset(logo, fetchMock as unknown as typeof fetch);
    expect(materialized.assetRecord.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(materialized.assetRecord.license).toBe("CC0");

    // ZERO LLM: none of the URLs touched an LLM provider.
    const llmHits = seenUrls.filter((u) =>
      /openai|anthropic|generativelanguage|groq|deepseek|gemini|claude/i.test(u)
    );
    expect(llmHits).toEqual([]);
  });
});