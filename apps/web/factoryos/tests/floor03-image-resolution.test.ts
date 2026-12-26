import { describe, expect, it } from "vitest";
import {
  buildFloor03QueryCandidates,
  resolveFloor03PhotographicImage,
  type Floor03FetchLike,
} from "../core/overseer/floor03-image-resolver";
import { buildFactoryTaskNodesForCommand } from "../core/overseer/OverseerControlPlane";
import { TaskDAGExecutor, TaskDAGPlanner } from "../core/overseer/TaskDAGPlanner";

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("Floor 03 image query simplification", () => {
  it("strips camera/style noise and emits multi-word subject-grounded fallbacks", () => {
    const candidates = buildFloor03QueryCandidates({
      promptText:
        "Cinematic 4k photorealistic camera exploration of a black hole sphere in deep space",
      topic: "Deep Space Exploration",
    });

    expect(candidates).toContain("black hole");
    expect(candidates).toContain("deep space galaxy");
    expect(candidates).toContain("cosmic nebula stars");
    expect(candidates).toContain("deep space photography");
    for (const query of candidates) {
      expect(query.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(2);
      expect(query).not.toMatch(
        /\b(camera|cinematic|4k|photorealistic|exploration|sphere|hd)\b/i,
      );
    }
  });
});

describe("Floor 03 photographic image resolver", () => {
  it("fails over when provider 1 returns 429 and provider 2 returns 0 results", async () => {
    const fetchImpl: Floor03FetchLike = async (url, init) => {
      if (url.includes("api.pexels.com")) {
        return new Response("rate limited", { status: 429 });
      }
      if (url.includes("api.openverse.org")) {
        return jsonResponse({ results: [] });
      }
      if (url.includes("commons.wikimedia.org")) {
        return jsonResponse({
          query: {
            pages: {
              "1": {
                title: "Black hole in space",
                imageinfo: [
                  {
                    thumburl: "https://upload.wikimedia.org/black_hole_1280.jpg",
                    extmetadata: {
                      ImageDescription: { value: "Black hole deep space photo" },
                    },
                  },
                ],
              },
            },
          },
        });
      }
      if (url === "https://upload.wikimedia.org/black_hole_1280.jpg") {
        expect(init?.method).toBe("HEAD");
        return new Response(null, {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const result = await resolveFloor03PhotographicImage({
      queryCandidates: ["black hole"],
      sceneRelevanceText: "black hole deep space",
      usedUrls: new Set<string>(),
      rejectedUrls: new Set<string>(),
      verifySafety: async () => ({
        safe: true,
        category: "SAFE_SCENERY",
        reason: "test-safe",
      }),
      fetchImpl,
      env: { PEXELS_API_KEY: "test-key" },
      timeoutMs: 200,
      logger: () => {},
    });

    expect(result.url).toBe("https://upload.wikimedia.org/black_hole_1280.jpg");
    expect(result.provider).toBe("wikimedia");
    expect(result.attempts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provider: "pexels", status: 429 }),
        expect.objectContaining({
          provider: "openverse",
          status: 200,
          candidateCount: 0,
        }),
      ]),
    );
  });

  it("skips a slow candidate and a 403 candidate in favor of a reachable 200 candidate", async () => {
    const slowUrl = "https://slow.example/black_hole_a.jpg";
    const forbiddenUrl = "https://forbidden.example/black_hole_b.jpg";
    const goodUrl = "https://good.example/black_hole_c.jpg";

    const fetchImpl: Floor03FetchLike = async (url, init) => {
      if (url.includes("api.openverse.org")) {
        return jsonResponse({
          results: [
            { url: slowUrl, title: "Black hole slow host", tags: ["space"] },
            { url: forbiddenUrl, title: "Black hole forbidden host", tags: ["space"] },
            { url: goodUrl, title: "Black hole reachable host", tags: ["space"] },
          ],
        });
      }
      if (url === slowUrl) {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      }
      if (url === forbiddenUrl) {
        return new Response("forbidden", { status: 403 });
      }
      if (url === goodUrl) {
        return new Response(null, {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const result = await resolveFloor03PhotographicImage({
      queryCandidates: ["black hole"],
      sceneRelevanceText: "black hole deep space",
      usedUrls: new Set<string>(),
      rejectedUrls: new Set<string>(),
      verifySafety: async () => ({
        safe: true,
        category: "SAFE_SCENERY",
        reason: "test-safe",
      }),
      fetchImpl,
      env: {},
      timeoutMs: 40,
      logger: () => {},
    });

    expect(result.url).toBe(goodUrl);
    expect(result.provider).toBe("openverse");
    expect(result.rejections.some((r) => r.includes(slowUrl) && /timeout/i.test(r))).toBe(true);
    expect(result.rejections.some((r) => r.includes(forbiddenUrl) && /403/.test(r))).toBe(true);
  });

  it("fails closed when every provider returns zero reachable photos", async () => {
    let safetyCalls = 0;
    const fetchImpl: Floor03FetchLike = async (url) => {
      if (url.includes("api.openverse.org")) {
        return new Response("rate limited", { status: 429 });
      }
      if (url.includes("commons.wikimedia.org")) {
        return jsonResponse({
          query: {
            pages: {
              "1": {
                title: "Black hole dead link",
                imageinfo: [
                  {
                    thumburl: "https://dead.example/black_hole_1280.jpg",
                    extmetadata: {
                      ImageDescription: { value: "Black hole deep space photo" },
                    },
                  },
                ],
              },
            },
          },
        });
      }
      if (url === "https://dead.example/black_hole_1280.jpg") {
        return new Response("not found", { status: 404 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const result = await resolveFloor03PhotographicImage({
      queryCandidates: ["black hole"],
      sceneRelevanceText: "black hole deep space",
      usedUrls: new Set<string>(),
      rejectedUrls: new Set<string>(),
      verifySafety: async () => {
        safetyCalls += 1;
        return { safe: true, category: "SAFE_SCENERY", reason: "should-not-run" };
      },
      fetchImpl,
      env: {},
      timeoutMs: 100,
      logger: () => {},
    });

    expect(result.url).toBeUndefined();
    expect(safetyCalls).toBe(0);
    expect(result.attempts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provider: "openverse", status: 429 }),
        expect.objectContaining({ provider: "wikimedia", status: 200 }),
      ]),
    );
    expect(result.rejections.some((r) => /404/.test(r))).toBe(true);
  });
});

describe("Floor 03 -> Floor 04 DAG dependency", () => {
  it("F04 depends on F03 so it cannot race ahead of resolved scene images", () => {
    const nodes = buildFactoryTaskNodesForCommand("generate video about black holes");
    const f03 = nodes.find((n) => n.taskId === "task_f03_asset_realization");
    const f04 = nodes.find((n) => n.taskId === "task_f04_media_synthesis");

    expect(f03).toBeDefined();
    expect(f04).toBeDefined();
    expect(f04!.dependencies).toContain("task_f03_asset_realization");
  });

  it("DAG executor starts F04 only after F03 completes", async () => {
    const planner = new TaskDAGPlanner();
    const executor = new TaskDAGExecutor();
    const dag = planner.createDAG(
      "goal_f04_dependency",
      buildFactoryTaskNodesForCommand("generate video about black holes"),
    );
    const events: string[] = [];
    let f03Completed = false;

    const result = await executor.executeDAG(
      dag,
      {
        FLOOR_STRATEGY: async () => ({ status: "OK" }),
        FLOOR_SCRIPTING: async () => ({ status: "OK" }),
        FLOOR_ASSET_REALIZATION: async () => {
          events.push("f03:start");
          await new Promise((resolve) => setTimeout(resolve, 25));
          f03Completed = true;
          events.push("f03:end");
          return { status: "OK" };
        },
        FLOOR_MEDIA_SYNTHESIS: async () => {
          events.push(`f04:start:f03Completed=${f03Completed}`);
          if (!f03Completed) throw new Error("F04_RACED_F03");
          return { status: "OK" };
        },
        FLOOR_TIMELINE_COMPOSITION: async () => ({ status: "OK" }),
        FLOOR_RENDERING: async () => ({ status: "OK" }),
        FLOOR_VERIFICATION: async () => ({ status: "OK" }),
      },
      { maxParallelTasks: 3, executionTimeoutMs: 5000 },
    );

    expect(result.status).toBe("COMPLETED");
    expect(events).toContain("f04:start:f03Completed=true");
    expect(events.indexOf("f03:end")).toBeLessThan(
      events.indexOf("f04:start:f03Completed=true"),
    );
  });
});
