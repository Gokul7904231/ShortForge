import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/auth";
import { can } from "@/lib/auth/capability-policy";
import { SchedulerService } from "@/lib/scheduler/SchedulerService";
import { db } from "@/lib/firebase-admin";

export const dynamic = "force-dynamic";

type SessionResult =
  | { ok: true; user: { uid: string; role?: string } }
  | { ok: false; response: NextResponse };

async function resolveSession(req: NextRequest): Promise<SessionResult> {
  try {
    const { user } = await verifySession(req);
    if (!user) {
      return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
    }
    return { ok: true, user: user as { uid: string; role?: string } };
  } catch (err: any) {
    const status = err?.status === 403 ? 403 : 401;
    return {
      ok: false,
      response: NextResponse.json(
        { error: status === 401 ? "Unauthorized" : err?.message || "Forbidden" },
        { status },
      ),
    };
  }
}

function isAdminRole(role?: string): boolean {
  const upper = (role || "").toUpperCase();
  return upper === "ADMIN" || upper === "OWNER";
}

function parseDaysOfWeek(value: unknown): number[] | undefined | null {
  if (value === undefined) return undefined;
  if (value === null) return undefined;
  if (!Array.isArray(value)) return null;
  const days: number[] = [];
  for (const raw of value) {
    const day = Number(raw);
    if (!Number.isInteger(day) || day < 0 || day > 7) return null;
    days.push(day);
  }
  return days;
}

export async function GET(req: NextRequest) {
  const session = await resolveSession(req);
  if ("response" in session) return session.response;
  const { user } = session;

  if (!can(user, "SCHEDULING")) {
    return NextResponse.json(
      { error: "Automated scheduling is a Pro feature. Please upgrade your tier." },
      { status: 403 },
    );
  }

  try {
    const schedules = await SchedulerService.listSchedules(user.uid);
    return NextResponse.json({ success: true, schedules });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to list schedules." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await resolveSession(req);
  if ("response" in session) return session.response;
  const { user } = session;

  if (!can(user, "SCHEDULING")) {
    return NextResponse.json(
      { error: "Automated scheduling is a Pro feature. Please upgrade your tier." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const { name, engineId, engine, quizMode, countryCode, topics, totalQuestions, time, timeOfDay, timezone, frequency, daysOfWeek, deliveryTarget, topic } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ error: "Schedule name is required." }, { status: 400 });
    }

    const parsedDays = parseDaysOfWeek(daysOfWeek);
    if (parsedDays === null) {
      return NextResponse.json({ error: "daysOfWeek must be an array of integers 0-7." }, { status: 400 });
    }

    const resolvedTime = time || timeOfDay || "20:00";
    if (!/^\d{1,2}:\d{2}$/.test(resolvedTime)) {
      return NextResponse.json({ error: "time/timeOfDay must be HH:MM." }, { status: 400 });
    }

    const resolvedFrequency = frequency === "WEEKLY" ? "WEEKLY" : "DAILY";

    const created = await SchedulerService.createSchedule({
      ownerId: user.uid,
      userRole: user.role,
      name: name.trim(),
      topic: typeof topic === "string" && topic.trim() ? topic.trim() : undefined,
      engineId: engineId || engine || "quiz",
      quizMode: quizMode || "geo",
      countryCode: countryCode || "IN",
      topics: topics || [],
      totalQuestions: totalQuestions || 6,
      time: resolvedTime,
      timezone: timezone || "Asia/Kolkata",
      frequency: resolvedFrequency,
      daysOfWeek: parsedDays,
      deliveryTarget: deliveryTarget || "GOOGLE_DRIVE",
      enabled: true,
    });

    return NextResponse.json({ success: true, schedule: created });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to create schedule." }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const session = await resolveSession(req);
  if ("response" in session) return session.response;
  const { user } = session;

  if (!can(user, "SCHEDULING")) {
    return NextResponse.json(
      { error: "Automated scheduling is a Pro feature. Please upgrade your tier." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const { searchParams } = new URL(req.url);
    const scheduleId = body.scheduleId || body.id || searchParams.get("id");
    if (!scheduleId) {
      return NextResponse.json({ error: "Missing scheduleId" }, { status: 400 });
    }

    const docRef = db.collection("schedules").doc(String(scheduleId));
    const doc = await docRef.get();
    if (!doc.exists) {
      return NextResponse.json({ error: "Schedule not found or unauthorized." }, { status: 404 });
    }

    const existing = doc.data() as any;
    const ownerId = existing.ownerId ?? existing.userId;
    if (ownerId !== user.uid && !isAdminRole(user.role)) {
      return NextResponse.json({ error: "Schedule not found or unauthorized." }, { status: 404 });
    }

    const updates: Record<string, any> = {};

    if (body.status !== undefined) {
      const status = String(body.status).toUpperCase();
      if (status !== "ACTIVE" && status !== "PAUSED") {
        return NextResponse.json({ error: "status must be ACTIVE or PAUSED." }, { status: 400 });
      }
      updates.status = status;
      updates.enabled = status === "ACTIVE";
      if (status === "PAUSED") updates.pauseReason = body.pauseReason || "Paused by owner.";
      if (status === "ACTIVE") updates.pauseReason = null;
    }

    if (body.timeOfDay !== undefined || body.time !== undefined) {
      const nextTime = String(body.timeOfDay ?? body.time);
      if (!/^\d{1,2}:\d{2}$/.test(nextTime)) {
        return NextResponse.json({ error: "timeOfDay must be HH:MM." }, { status: 400 });
      }
      updates.time = nextTime;
    }

    if (body.timezone !== undefined) {
      const tz = String(body.timezone);
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
      } catch {
        return NextResponse.json({ error: "Invalid IANA timezone." }, { status: 400 });
      }
      updates.timezone = tz;
    }

    if (body.frequency !== undefined) {
      const freq = String(body.frequency).toUpperCase();
      if (freq !== "DAILY" && freq !== "WEEKLY") {
        return NextResponse.json({ error: "frequency must be DAILY or WEEKLY." }, { status: 400 });
      }
      updates.frequency = freq;
    }

    if (body.daysOfWeek !== undefined) {
      const parsedDays = parseDaysOfWeek(body.daysOfWeek);
      if (parsedDays === null) {
        return NextResponse.json({ error: "daysOfWeek must be an array of integers 0-7." }, { status: 400 });
      }
      updates.daysOfWeek = parsedDays;
    }

    if (body.engine !== undefined || body.engineId !== undefined) {
      const engine = String(body.engineId ?? body.engine).trim();
      if (!engine) {
        return NextResponse.json({ error: "engine is required." }, { status: 400 });
      }
      updates.engineId = engine;
    }

    if (body.topic !== undefined) {
      updates.topic = String(body.topic);
    }

    if (body.name !== undefined && String(body.name).trim()) {
      updates.name = String(body.name).trim();
    }

    if (body.deliveryTarget !== undefined) {
      updates.deliveryTarget = body.deliveryTarget;
    }

    updates.updatedAt = new Date().toISOString();

    const scheduleChanged =
      updates.time !== undefined ||
      updates.timezone !== undefined ||
      updates.frequency !== undefined ||
      updates.daysOfWeek !== undefined;
    const resumed = updates.status === "ACTIVE" && existing.status !== "ACTIVE";

    if (scheduleChanged || resumed || (updates.status === "ACTIVE" && !existing.nextRunAt)) {
      const merged = { ...existing, ...updates } as any;
      updates.nextRunAt = SchedulerService.computeNextRunAt(
        merged.time,
        merged.timezone,
        merged.frequency,
        merged.daysOfWeek,
      );
    }

    await docRef.update(updates);

    return NextResponse.json({
      success: true,
      scheduleId: String(scheduleId),
      schedule: { id: String(scheduleId), ...existing, ...updates },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to update schedule." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const session = await resolveSession(req);
  if ("response" in session) return session.response;
  const { user } = session;

  if (!can(user, "SCHEDULING")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const scheduleId = searchParams.get("id");
    if (!scheduleId) {
      return NextResponse.json({ error: "Missing scheduleId" }, { status: 400 });
    }

    const doc = await db.collection("schedules").doc(scheduleId).get();
    const existing = doc.exists ? (doc.data() as any) : null;
    const ownerId = existing?.ownerId ?? existing?.userId;
    if (!doc.exists || (ownerId !== user.uid && !isAdminRole(user.role))) {
      return NextResponse.json({ error: "Schedule not found or unauthorized." }, { status: 404 });
    }

    await db.collection("schedules").doc(scheduleId).delete();
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to delete schedule." }, { status: 500 });
  }
}
