import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertFloor03PhysicalMediaProduced,
  buildSubjectFallbacks,
  materializeFloor03Image,
  resolveFloor03PhotographicImage,
  setFloor03PhysicalMediaProduced,
  type Floor03FetchLike,
} from "../core/overseer/floor03-image-resolver";
import { buildFactoryTaskNodesForCommand } from "../core/overseer/OverseerControlPlane";
import { TaskDAGExecutor, TaskDAGPlanner } from "../core/overseer/TaskDAGPlanner";

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("Floor 03 physical media realization", () => {
  it("downloads verifies and writes real media bytes, sets physicalMediaProduced=true, and advances F03 -> F05 -> F06", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "sf-f03-media-"));
    tempDirs.push(outDir);
    const imageUrl = "https://img.example/scene.png";
    const fetchImpl: Floor03FetchLike = async (url, init) => {
      if (url.includes("api.openverse.org")) {
        return jsonResponse({
          results: [
            {
              url: imageUrl,
              title: "Black hole deep space photo",
              tags: ["space", "black hole"],
              description: "Black hole deep space photo",
            },
          ],
        });
      }
      if (url === imageUrl) {
        if (init?.method === "HEAD") {
          return new Response(null, { status: 200, headers: { "Content-Type": "image/png" } });
        }
        return new Response(ONE_PIXEL_PNG, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const resolved = await resolveFloor03PhotographicImage({
      queryCandidates: ["black hole"],
      sceneRelevanceText: "black hole deep space",
      usedUrls: new Set<string>(),
      rejectedUrls: new Set<string>(),
      verifySafety: async () => ({ safe: true, category: "SAFE_SCENERY" }),
      fetchImpl,
      env: {},
      timeoutMs: 200,
      logger: () => {},
    });
    expect(resolved.url).toBe(imageUrl);

    const materialized = await materializeFloor03Image({
      url: resolved.url!,
      sceneId: "scene_1",
      outputDir: outDir,
      fetchImpl,
      timeoutMs: 200,
    });
    expect(materialized.format).toBe("png");
    expect(materialized.bytes).toBe(ONE_PIXEL_PNG.length);
    expect(readFileSync(materialized.localPath).equals(ONE_PIXEL_PNG)).toBe(true);

    const handoff: Record<string, any> = { floor_id: "floor03_asset_realization" };
    const scenes = [
      {
        sceneId: "scene_1",
        imageUrl: resolved.url!,
        imagePath: materialized.localPath,
        imageMime: materialized.mime,
        imageBytes: materialized.bytes,
        imageSha256: materialized.sha256,
      },
    ];
    expect(setFloor03PhysicalMediaProduced(handoff, 1, scenes)).toBe(true);
    expect(handoff.physicalMediaProduced).toBe(true);
    expect(handoff.physical_media).toHaveLength(1);
    expect(assertFloor03PhysicalMediaProduced(handoff)).toBe(true);

    const events: string[] = [];
    const planner = new TaskDAGPlanner();
    const executor = new TaskDAGExecutor();
    const dag = planner.createDAG(
      "goal_f03_physical_handoff",
      buildFactoryTaskNodesForCommand("generate video about black holes"),
    );
    const result = await executor.executeDAG(
      dag,
      {
        FLOOR_STRATEGY: async () => ({ status: "OK" }),
        FLOOR_SCRIPTING: async () => ({ status: "OK" }),
        FLOOR_ASSET_REALIZATION: async () => {
          if (!setFloor03PhysicalMediaProduced(handoff, 1, scenes)) {
            throw new Error("physical media not materialized");
          }
          assertFloor03PhysicalMediaProduced(handoff);
          events.push("f03:OK");
          return { status: "OK" };
        },
        FLOOR_MEDIA_SYNTHESIS: async () => {
          expect(handoff.physicalMediaProduced).toBe(true);
          events.push("f04:OK");
          return { status: "OK" };
        },
        FLOOR_TIMELINE_COMPOSITION: async () => {
          events.push("f05:OK");
          return { status: "OK" };
        },
        FLOOR_RENDERING: async () => {
          events.push("f06:OK");
          return { status: "OK" };
        },
        FLOOR_VERIFICATION: async () => ({ status: "OK" }),
      },
      { maxParallelTasks: 2, executionTimeoutMs: 5000 },
    );
    expect(result.status).toBe("COMPLETED");
    expect(events.indexOf("f03:OK")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("f04:OK")).toBeGreaterThan(events.indexOf("f03:OK"));
    expect(events.indexOf("f05:OK")).toBeGreaterThan(events.indexOf("f04:OK"));
    expect(events.indexOf("f06:OK")).toBeGreaterThan(events.indexOf("f05:OK"));
  });

  it("fails closed with physicalMediaProduced=false and F03_PLAN_ONLY_REJECTED when all providers fail", async () => {
    const fetchImpl: Floor03FetchLike = async (url) => {
      if (url.includes("api.openverse.org")) return new Response("limited", { status: 429 });
      if (url.includes("commons.wikimedia.org")) return jsonResponse({ query: { pages: {} } });
      return new Response("unavailable", { status: 503 });
    };

    const resolved = await resolveFloor03PhotographicImage({
      queryCandidates: ["black hole"],
      sceneRelevanceText: "black hole deep space",
      usedUrls: new Set<string>(),
      rejectedUrls: new Set<string>(),
      verifySafety: async () => ({ safe: true, category: "SAFE_SCENERY" }),
      fetchImpl,
      env: {},
      timeoutMs: 100,
      logger: () => {},
    });
    expect(resolved.url).toBeUndefined();
    expect(resolved.attempts.some((a) => a.provider === "picsum")).toBe(false);

    const handoff: Record<string, any> = {};
    expect(
      setFloor03PhysicalMediaProduced(handoff, 1, [], ["no reachable media resolved"]),
    ).toBe(false);
    expect(handoff.physicalMediaProduced).toBe(false);
    expect(() => assertFloor03PhysicalMediaProduced(handoff)).toThrow(/F03_PLAN_ONLY_REJECTED/);
  });

  it("rejects declared media when the physical file is missing and rejects corrupt or tiny bytes", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "sf-f03-media-bad-"));
    tempDirs.push(outDir);
    const handoff: Record<string, any> = {};
    expect(
      setFloor03PhysicalMediaProduced(handoff, 1, [
        {
          sceneId: "scene_1",
          imageUrl: "https://img.example/missing.png",
          imagePath: path.join(outDir, "missing.png"),
          imageBytes: 1234,
          imageSha256: "a".repeat(64),
        },
      ]),
    ).toBe(false);
    expect(() => assertFloor03PhysicalMediaProduced(handoff)).toThrow(
      /F03_PLAN_ONLY_REJECTED/,
    );

    const tiny = path.join(outDir, "tiny.png");
    writeFileSync(tiny, Buffer.from("not-an-image"));
    expect(
      setFloor03PhysicalMediaProduced(handoff, 1, [
        {
          sceneId: "scene_1",
          imageUrl: "https://img.example/tiny.png",
          imagePath: tiny,
          imageBytes: 12,
          imageSha256: "b".repeat(64),
        },
      ]),
    ).toBe(false);

    const fetchImpl: Floor03FetchLike = async () =>
      new Response(Buffer.from("<html>not an image</html>"), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    await expect(
      materializeFloor03Image({
        url: "https://img.example/fake.jpg",
        sceneId: "scene_1",
        outputDir: outDir,
        fetchImpl,
        timeoutMs: 100,
      }),
    ).rejects.toThrow(/too small|corrupt|format/i);
  });

  it("filters abstract stop-words and anchors fallbacks to concrete scene nouns", () => {
    const fallbacks = buildSubjectFallbacks(
      "retro computer terminal glowing green",
      "history of the internet",
    );
    expect(fallbacks).not.toContain("history");
    expect(fallbacks.some((q) => q.includes("retro") || q.includes("computer"))).toBe(true);

    const phoneFallbacks = buildSubjectFallbacks(
      "modern smartphone displaying fast",
      "history of the internet",
    );
    expect(phoneFallbacks).not.toContain("history");
    expect(phoneFallbacks).not.toContain("modern");
    expect(phoneFallbacks).not.toContain("displaying");
    expect(phoneFallbacks).not.toContain("fast");
    expect(phoneFallbacks.every((q) => q.split(/\s+/).filter(Boolean).length >= 2)).toBe(true);
  });

  it("never emits single-word fallback queries like 'marina' or 'dives'", () => {
    const fallbacks = buildSubjectFallbacks(
      "dives rapidly down water",
      "marina trench",
    );
    expect(fallbacks).not.toContain("marina");
    expect(fallbacks).not.toContain("dives");
    expect(fallbacks.every((q) => q.split(/\s+/).filter(Boolean).length >= 2)).toBe(true);
    expect(fallbacks).toContain("deep ocean underwater");
  });
});
