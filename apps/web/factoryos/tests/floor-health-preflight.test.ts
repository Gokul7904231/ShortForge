import { afterEach, describe, expect, it, vi } from "vitest";
import { checkFloorHealthPreflight } from "../core/bridge/FloorHealthPreflight";

describe("FloorHealthPreflight", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns ok when all configured floors respond 200", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ status: "healthy" }), { status: 200 })),
    );

    const result = await checkFloorHealthPreflight({
      force: true,
      env: {
        NODE_ENV: "development",
        FLOOR01_SERVICE_URL: "http://127.0.0.1:8101",
        FLOOR02_SERVICE_URL: "http://127.0.0.1:8102",
        FLOOR03_SERVICE_URL: "http://127.0.0.1:8103",
      },
    });

    expect(result.ok).toBe(true);
    expect(result.unhealthyFloors).toEqual([]);
  });

  it("rejects admission with typed unhealthyFloors when a floor is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        if (String(url).includes("8101")) {
          throw new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") });
        }
        return new Response("ok", { status: 200 });
      }),
    );

    const result = await checkFloorHealthPreflight({
      force: true,
      env: {
        NODE_ENV: "development",
        FLOOR01_SERVICE_URL: "http://127.0.0.1:8101",
        FLOOR02_SERVICE_URL: "http://127.0.0.1:8102",
      },
    });

    expect(result.ok).toBe(false);
    expect(result.unhealthyFloors).toHaveLength(1);
    expect(result.unhealthyFloors[0]).toMatchObject({
      floor: "f01",
      url: "http://127.0.0.1:8101/health",
    });
  });

  it("is decoupled in production unless explicitly enforced", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await checkFloorHealthPreflight({
      force: true,
      env: {
        NODE_ENV: "production",
        FLOOR01_SERVICE_URL: "http://127.0.0.1:8101",
      },
    });

    expect(result.ok).toBe(true);
    expect(result.skipped).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enforces floor health at mission-start even in production when floor URLs are configured", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 503 })),
    );

    const result = await checkFloorHealthPreflight({
      mode: "mission-start",
      force: true,
      env: {
        NODE_ENV: "production",
        FLOOR01_SERVICE_URL: "http://127.0.0.1:8101",
      },
    });

    expect(result.ok).toBe(false);
    expect(result.skipped).toBeUndefined();
    expect(result.unhealthyFloors).toHaveLength(1);
    expect(result.unhealthyFloors[0].floor).toBe("f01");
  });
});
