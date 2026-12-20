import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";

let mockSession: { uid: string; role: string } | null = null;

async function loadModules() {
  vi.resetModules();
  vi.doMock("@/lib/auth/auth", async (importOriginal) => {
    const actual = await importOriginal<any>();
    return {
      ...actual,
      verifySession: vi.fn(async () => {
        if (!mockSession) {
          const { UnauthorizedError } = await import("@/lib/auth/errors");
          throw new UnauthorizedError("Session cookie missing or expired.");
        }
        return { user: mockSession, isSecretKey: false };
      }),
    };
  });
  vi.doMock("@/factoryos/core/bridge/FloorHealthPreflight", () => ({
    checkFloorHealthPreflight: vi.fn(async () => ({ ok: true, unhealthyFloors: [] })),
  }));
  vi.doMock("@/lib/mission-queue", () => ({
    admitMission: vi.fn(async () => ({ admitted: true })),
  }));
  vi.doMock("@/lib/generate-video-mission", () => ({
    handOffMission: vi.fn(async () => ({ ok: true, mode: "test" })),
  }));

  const dbMod = await import("@/lib/firebase-admin");
  const svcMod = await import("@/lib/scheduler/SchedulerService");
  const schedulerRoute = await import("@/app/api/scheduler/route");
  const genVideoRoute = await import("@/app/api/generate-video/route");
  return {
    db: dbMod.db,
    SchedulerService: svcMod.SchedulerService,
    schedulerRoute,
    genVideoRoute,
  };
}

const BASE = "https://shortforge.gokul.software/api/scheduler";

function jsonRequest(url: string, method: string, body?: any): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as any;
}

describe("Scheduler API — auth, PATCH and owner isolation", () => {
  beforeEach(() => {
    mockSession = null;
    (globalThis as any).__mock_firestore = {};
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.INTERNAL_API_SECRET_KEY;
    delete process.env.CRON_SECRET;
    delete process.env.APP_ORIGIN;
  });

  it("returns 401 for unauthenticated GET/POST/PATCH/DELETE", async () => {
    const { schedulerRoute } = await loadModules();
    const responses = await Promise.all([
      schedulerRoute.GET(new Request(BASE) as any),
      schedulerRoute.POST(jsonRequest(BASE, "POST", { name: "My schedule" }) as any),
      schedulerRoute.PATCH(jsonRequest(BASE, "PATCH", { scheduleId: "sched_x", status: "PAUSED" }) as any),
      schedulerRoute.DELETE(new Request(`${BASE}?id=sched_x`, { method: "DELETE" }) as any),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it("PATCH pauses/resumes own schedule and blocks cross-user patch/delete", async () => {
    const { db, schedulerRoute } = await loadModules();
    await db.collection("schedules").doc("sched_owner_a").set({
      scheduleId: "sched_owner_a",
      ownerId: "userA",
      name: "A schedule",
      engineId: "coding",
      topic: "TypeScript Discriminated Unions",
      time: "09:00",
      timezone: "UTC",
      frequency: "DAILY",
      status: "ACTIVE",
      enabled: true,
      nextRunAt: "2020-01-01T00:00:00.000Z",
      failureCount: 0,
    });

    // User B (PRO has SCHEDULING) cannot patch or delete User A's schedule.
    mockSession = { uid: "userB", role: "PRO" };
    const crossPatch = await schedulerRoute.PATCH(
      jsonRequest(BASE, "PATCH", { scheduleId: "sched_owner_a", status: "PAUSED" }) as any,
    );
    expect(crossPatch.status).toBe(404);
    const crossDelete = await schedulerRoute.DELETE(
      new Request(`${BASE}?id=sched_owner_a`, { method: "DELETE" }) as any,
    );
    expect(crossDelete.status).toBe(404);

    // Owner pauses, then resumes.
    mockSession = { uid: "userA", role: "PRO" };
    const pause = await schedulerRoute.PATCH(
      jsonRequest(BASE, "PATCH", { scheduleId: "sched_owner_a", status: "PAUSED" }) as any,
    );
    expect(pause.status).toBe(200);
    const pausedBody = await pause.json();
    expect(pausedBody.schedule.status).toBe("PAUSED");
    expect(pausedBody.schedule.enabled).toBe(false);

    const resume = await schedulerRoute.PATCH(
      jsonRequest(BASE, "PATCH", {
        scheduleId: "sched_owner_a",
        status: "ACTIVE",
        timeOfDay: "21:30",
        timezone: "Asia/Kolkata",
        frequency: "WEEKLY",
        daysOfWeek: [1, 3, 5],
        engine: "facts",
        topic: "How Coral Reefs Build Islands",
      }) as any,
    );
    expect(resume.status).toBe(200);
    const resumedBody = await resume.json();
    expect(resumedBody.schedule.status).toBe("ACTIVE");
    expect(resumedBody.schedule.enabled).toBe(true);
    expect(resumedBody.schedule.time).toBe("21:30");
    expect(resumedBody.schedule.timezone).toBe("Asia/Kolkata");
    expect(resumedBody.schedule.frequency).toBe("WEEKLY");
    expect(resumedBody.schedule.daysOfWeek).toEqual([1, 3, 5]);
    expect(resumedBody.schedule.engineId).toBe("facts");
    expect(resumedBody.schedule.topic).toBe("How Coral Reefs Build Islands");
    expect(Date.parse(resumedBody.schedule.nextRunAt)).toBeGreaterThan(Date.now());
    expect([1, 3, 5]).toContain(new Date(resumedBody.schedule.nextRunAt).getUTCDay() === 0 ? 7 : new Date(resumedBody.schedule.nextRunAt).getUTCDay());

    // Owner (non-admin) deletes own schedule.
    const del = await schedulerRoute.DELETE(
      new Request(`${BASE}?id=sched_owner_a`, { method: "DELETE" }) as any,
    );
    expect(del.status).toBe(200);
  });
});

describe("SchedulerService — timezone, weekly cadence and engine payloads", () => {
  beforeEach(() => {
    mockSession = null;
    (globalThis as any).__mock_firestore = {};
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.INTERNAL_API_SECRET_KEY;
    delete process.env.CRON_SECRET;
    delete process.env.APP_ORIGIN;
  });

  it("computeNextRunAt respects non-UTC timezones and falls back safely", async () => {
    const { SchedulerService } = await loadModules();
    // Sunday 2026-12-20 10:00 UTC = 15:30 IST = 05:00 EST
    const from = new Date("2026-12-20T10:00:00.000Z");

    // 20:00 IST = 14:30 UTC same day
    expect(SchedulerService.computeNextRunAt("20:00", "Asia/Kolkata", "DAILY", undefined, from)).toBe(
      "2026-12-20T14:30:00.000Z",
    );
    // 08:00 IST already passed today -> next day 02:30 UTC
    expect(SchedulerService.computeNextRunAt("08:00", "Asia/Kolkata", "DAILY", undefined, from)).toBe(
      "2026-12-21T02:30:00.000Z",
    );
    // 09:30 EST = 14:30 UTC same day
    expect(
      SchedulerService.computeNextRunAt("09:30", "America/New_York", "DAILY", undefined, from),
    ).toBe("2026-12-20T14:30:00.000Z");
    // Invalid timezone falls back to UTC instead of throwing
    expect(SchedulerService.computeNextRunAt("12:00", "Not/A_Zone", "DAILY", undefined, from)).toBe(
      "2026-12-20T12:00:00.000Z",
    );
  });

  it("computeNextRunAt respects WEEKLY daysOfWeek", async () => {
    const { SchedulerService } = await loadModules();
    // Sunday 2026-12-20 10:00 UTC
    const from = new Date("2026-12-20T10:00:00.000Z");
    // Next Monday 08:00 UTC
    expect(SchedulerService.computeNextRunAt("08:00", "UTC", "WEEKLY", [1], from)).toBe(
      "2026-12-21T08:00:00.000Z",
    );
    // Sunday 08:00 already passed -> next Sunday
    expect(SchedulerService.computeNextRunAt("08:00", "UTC", "WEEKLY", [0], from)).toBe(
      "2026-12-27T08:00:00.000Z",
    );
  });

  it("buildJobPayload only adds quizContext for quiz, across all 7 live engines", async () => {
    const { SchedulerService } = await loadModules();
    const base: any = {
      scheduleId: "x",
      ownerId: "o",
      name: "n",
      topic: "TypeScript Discriminated Unions",
      quizMode: "geo",
      countryCode: "IN",
      topics: [],
      totalQuestions: 6,
      time: "20:00",
      timezone: "UTC",
      frequency: "DAILY",
      deliveryTarget: "GOOGLE_DRIVE",
      enabled: true,
      status: "ACTIVE",
      nextRunAt: "",
      failureCount: 0,
      createdAt: "",
      updatedAt: "",
    };

    for (const engineId of ["coding", "facts", "history", "guess-flag", "psychology", "guess-logo"]) {
      const payload = SchedulerService.buildJobPayload({ ...base, engineId });
      expect(payload.engineId).toBe(engineId);
      expect(payload.topic).toBe("TypeScript Discriminated Unions");
      expect(payload.quizContext).toBeUndefined();
    }

    const quizPayload = SchedulerService.buildJobPayload({ ...base, engineId: "quiz" });
    expect(quizPayload.quizContext).toMatchObject({ quizMode: "geo", countryCode: "IN", totalQuestions: 6 });
  });

  it("dispatches non-quiz coding schedule once per slot with internal auth and no duplicates", async () => {
    process.env.INTERNAL_API_SECRET_KEY = "sched-test-secret";
    process.env.APP_ORIGIN = "http://127.0.0.1:3000";
    const fetchMock = vi.fn(async (..._args: any[]) =>
      new Response(JSON.stringify({ jobId: "job_sched_1" }), {
        status: 202,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { db, SchedulerService } = await loadModules();
    const pastSlot = new Date(Date.now() - 5 * 60_000).toISOString();
    await db.collection("schedules").doc("sched_coding").set({
      scheduleId: "sched_coding",
      ownerId: "owner_1",
      name: "TypeScript Discriminated Unions",
      topic: "TypeScript Discriminated Unions",
      engineId: "coding",
      quizMode: "geo",
      time: "20:00",
      timezone: "UTC",
      frequency: "DAILY",
      status: "ACTIVE",
      enabled: true,
      nextRunAt: pastSlot,
      failureCount: 0,
    });

    const claimed = await SchedulerService.claimDueSchedules(5);
    const claimedSchedule = claimed.find((s: any) => s.scheduleId === "sched_coding");
    expect(claimedSchedule).toBeTruthy();

    await SchedulerService.executeSchedule(claimedSchedule, "http://127.0.0.1:3000");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as any[];
    expect(String(url)).toBe("http://127.0.0.1:3000/api/generate-video");
    const sentBody = JSON.parse(init.body);
    expect(sentBody.engineId).toBe("coding");
    expect(sentBody.topic).toBe("TypeScript Discriminated Unions");
    expect(sentBody.quizContext).toBeUndefined();
    expect(init.headers["x-factoryos-internal-caller"]).toBe("SCHEDULER");
    expect(init.headers["Authorization"]).toBe("Bearer sched-test-secret");
    expect(init.headers["x-internal-api-secret"]).toBe("sched-test-secret");
    expect(init.headers["x-scheduler-user-id"]).toBe("owner_1");

    const saved = (await db.collection("schedules").doc("sched_coding").get()).data() as any;
    expect(saved.lastJobId).toBe("job_sched_1");
    expect(saved.lastRunStatus).toBe("COMPLETED");
    expect(typeof saved.lastRunAt).toBe("string");
    expect(Date.parse(saved.nextRunAt)).toBeGreaterThan(Date.now());

    // Idempotency: replaying the exact same slot must not claim or dispatch again.
    await db.collection("schedules").doc("sched_coding").update({ nextRunAt: pastSlot });
    const replayClaimed = await SchedulerService.claimDueSchedules(5);
    expect(replayClaimed.find((s: any) => s.scheduleId === "sched_coding")).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("createSchedule omits undefined optional fields before persisting to Firestore", async () => {
    const { SchedulerService, db } = await loadModules();
    const created = await SchedulerService.createSchedule({
      ownerId: "owner_1",
      userRole: "OWNER",
      name: "No optional fields",
      topic: undefined,
      engineId: "coding",
      quizMode: "geo",
      countryCode: "IN",
      topics: [],
      totalQuestions: 6,
      time: "09:00",
      timezone: "UTC",
      frequency: "DAILY",
      daysOfWeek: undefined,
      deliveryTarget: "GOOGLE_DRIVE",
      enabled: true,
    } as any);
    const doc = await db.collection("schedules").doc(created.scheduleId).get();
    const stored = doc.data() as Record<string, any>;
    expect(stored.topic).toBeUndefined();
    expect(stored.daysOfWeek).toBeUndefined();
    expect(Object.keys(stored)).not.toContain("topic");
    expect(Object.keys(stored)).not.toContain("daysOfWeek");
    expect(Object.values(stored).some((v) => v === undefined)).toBe(false);
  });

  it("paused schedules are never claimed", async () => {
    const { db, SchedulerService } = await loadModules();
    await db.collection("schedules").doc("sched_paused").set({
      scheduleId: "sched_paused",
      ownerId: "owner_1",
      name: "Paused",
      engineId: "facts",
      time: "20:00",
      timezone: "UTC",
      frequency: "DAILY",
      status: "PAUSED",
      enabled: true,
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
      failureCount: 0,
    });
    const claimed = await SchedulerService.claimDueSchedules(5);
    expect(claimed.find((s: any) => s.scheduleId === "sched_paused")).toBeUndefined();
  });
});

describe("middleware — CRON_SECRET scoped to /api/cron", () => {
  const originalCron = process.env.CRON_SECRET;
  const originalInternal = process.env.INTERNAL_API_SECRET_KEY;

  afterEach(() => {
    if (originalCron === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalCron;
    if (originalInternal === undefined) delete process.env.INTERNAL_API_SECRET_KEY;
    else process.env.INTERNAL_API_SECRET_KEY = originalInternal;
  });

  it("accepts Bearer CRON_SECRET only on /api/cron/* and rejects it elsewhere", () => {
    process.env.CRON_SECRET = "cron-test-secret";
    process.env.INTERNAL_API_SECRET_KEY = "internal-test-secret";

    const cronAllowed = middleware(
      new NextRequest("https://shortforge.gokul.software/api/cron/scheduler", {
        headers: { authorization: "Bearer cron-test-secret" },
      }),
    );
    expect(cronAllowed.status).toBe(200);

    const otherDenied = middleware(
      new NextRequest("https://shortforge.gokul.software/api/scheduler", {
        headers: { authorization: "Bearer cron-test-secret" },
      }),
    );
    expect(otherDenied.status).toBe(401);

    const missingDenied = middleware(
      new NextRequest("https://shortforge.gokul.software/api/cron/scheduler"),
    );
    expect(missingDenied.status).toBe(401);
  });
});

describe("generate-video internal SCHEDULER authentication", () => {
  beforeEach(() => {
    mockSession = null;
    (globalThis as any).__mock_firestore = {};
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.INTERNAL_API_SECRET_KEY;
    delete process.env.CRON_SECRET;
  });

  it("rejects missing/wrong secret and accepts a valid internal secret", async () => {
    process.env.INTERNAL_API_SECRET_KEY = "generate-video-test-secret";
    const { genVideoRoute } = await loadModules();
    const url = "https://shortforge.gokul.software/api/generate-video";

    const makeReq = (headers: Record<string, string>) =>
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ topic: "Coding Test", engineId: "coding", durationSeconds: 45 }),
      }) as any;

    const missing = await genVideoRoute.POST(
      makeReq({ "x-factoryos-internal-caller": "SCHEDULER", "x-scheduler-user-id": "mock_owner_uid" }),
    );
    expect(missing.status).toBe(401);

    const wrong = await genVideoRoute.POST(
      makeReq({
        "x-factoryos-internal-caller": "SCHEDULER",
        "x-scheduler-user-id": "mock_owner_uid",
        "x-internal-api-secret": "wrong-secret",
      }),
    );
    expect(wrong.status).toBe(401);

    const valid = await genVideoRoute.POST(
      makeReq({
        "x-factoryos-internal-caller": "SCHEDULER",
        "x-scheduler-user-id": "mock_owner_uid",
        "x-internal-api-secret": "generate-video-test-secret",
      }),
    );
    expect(valid.status).not.toBe(401);
    expect(valid.status).not.toBe(403);
  });
});
