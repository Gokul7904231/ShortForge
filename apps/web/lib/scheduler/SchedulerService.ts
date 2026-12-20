/**
 * SchedulerService — FactoryOS Canonical Recurring Scheduler
 * 
 * Handles timezone-aware cron/interval calculations, deterministic execution idempotency,
 * atomic schedule claiming, trigger orchestration, and standard production job dispatching.
 */

import crypto from "crypto";
import { db } from "../firebase-admin";

export interface ScheduleDefinition {
  id?: string;
  scheduleId: string;
  ownerId: string;
  /** Legacy alias accepted on older documents. */
  userId?: string;
  userRole?: string;
  name: string;
  topic?: string;
  engineId: string;
  quizMode: "geo" | "custom_single" | "custom_multiple";
  countryCode?: string;
  topics?: Array<{ topicId: string; name: string; questionBudget?: number }>;
  totalQuestions?: number;
  time: string; // "HH:MM" e.g. "20:00"
  timezone: string; // "Asia/Kolkata", "America/New_York", etc.
  frequency: "DAILY" | "WEEKLY";
  daysOfWeek?: number[]; // [1, 3, 5] for Mon/Wed/Fri (0/7 = Sunday)
  deliveryTarget: "GOOGLE_DRIVE" | "LOCAL_OUTBOX";
  enabled: boolean;
  status: "ACTIVE" | "PAUSED" | "PAUSED_QUOTA" | "DISABLED" | "ERROR";
  nextRunAt: string; // ISO UTC
  lastRunAt?: string;
  lastRunStatus?: "COMPLETED" | "FAILED" | "PAUSED_QUOTA";
  lastExecutionId?: string;
  lastJobId?: string;
  failureCount: number;
  pauseReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleExecutionLog {
  executionId: string;
  scheduleId: string;
  ownerId: string;
  scheduledForUtc: string;
  jobId?: string;
  status: "PENDING" | "CLAIMED" | "COMPLETED" | "FAILED" | "PAUSED_QUOTA";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  driveFileId?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const ENGINE_ALIASES: Record<string, string> = {
  code: "coding",
  "coding-tech": "coding",
  guess_flag: "guess-flag",
  guess_logo: "guess-logo",
  "why-you-do-this": "psychology",
};

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** Resolves an IANA timezone, falling back to UTC for missing/invalid values. */
export function resolveTimezone(timezone?: string): string {
  if (!timezone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
    return timezone;
  } catch {
    return "UTC";
  }
}

function zonedParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || "0", 10);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** Converts a wall-clock time in an IANA timezone to the corresponding UTC instant. */
function localDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string,
): Date {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let instant = targetAsUtc;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(instant), tz);
    const localAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const offset = localAsUtc - instant;
    const next = targetAsUtc - offset;
    if (next === instant) break;
    instant = next;
  }
  return new Date(instant);
}

export class SchedulerService {
  /**
   * Computes the next run time in UTC based on time (HH:MM), IANA timezone,
   * cadence (DAILY / WEEKLY) and optional daysOfWeek (0/7 = Sunday).
   */
  static computeNextRunAt(
    time: string,
    timezone: string = "UTC",
    frequency: "DAILY" | "WEEKLY" = "DAILY",
    daysOfWeek?: number[],
    from: Date = new Date(),
  ): string {
    const [hoursStr, minutesStr] = (time || "20:00").split(":");
    const targetHours = clampInt(parseInt(hoursStr ?? "20", 10), 0, 23, 20);
    const targetMinutes = clampInt(parseInt(minutesStr ?? "0", 10), 0, 59, 0);
    const tz = resolveTimezone(timezone);

    const allowedDays =
      Array.isArray(daysOfWeek) && daysOfWeek.length > 0
        ? new Set(daysOfWeek.map((d) => ((Math.trunc(d) % 7) + 7) % 7))
        : null;

    const todayLocal = zonedParts(from, tz);
    const todayUtcMidnight = Date.UTC(todayLocal.year, todayLocal.month - 1, todayLocal.day);

    for (let offset = 0; offset <= 14; offset++) {
      const dayCursor = new Date(todayUtcMidnight + offset * DAY_MS);
      const year = dayCursor.getUTCFullYear();
      const month = dayCursor.getUTCMonth() + 1;
      const day = dayCursor.getUTCDate();
      const weekday = dayCursor.getUTCDay();
      if (frequency === "WEEKLY" && allowedDays && !allowedDays.has(weekday)) continue;

      const candidate = localDateTimeToUtc(year, month, day, targetHours, targetMinutes, tz);
      if (candidate.getTime() > from.getTime()) return candidate.toISOString();
    }

    return new Date(from.getTime() + DAY_MS).toISOString();
  }

  /** Next slot strictly after both `from` and the schedule's previous `nextRunAt`. */
  static nextRunAfter(schedule: ScheduleDefinition, from: Date = new Date()): string {
    const previous = schedule.nextRunAt ? Date.parse(schedule.nextRunAt) : 0;
    let next = this.computeNextRunAt(
      schedule.time,
      schedule.timezone,
      schedule.frequency,
      schedule.daysOfWeek,
      from,
    );
    for (let guard = 0; guard < 14 && previous && Date.parse(next) <= previous; guard++) {
      next = this.computeNextRunAt(
        schedule.time,
        schedule.timezone,
        schedule.frequency,
        schedule.daysOfWeek,
        new Date(Date.parse(next) + 1000),
      );
    }
    return next;
  }

  /**
   * Generates a deterministic SHA-256 execution ID to prevent duplicate executions.
   */
  static generateExecutionId(scheduleId: string, scheduledForUtc: string): string {
    const raw = `${scheduleId}_${scheduledForUtc}`;
    return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 24);
  }

  /**
   * Builds the /api/generate-video request body for the schedule's engine.
   * Only quiz carries quizContext; every other live v1 engine gets its own plain payload.
   */
  static buildJobPayload(schedule: ScheduleDefinition): Record<string, any> {
    const rawEngine = (schedule.engineId || "quiz").trim().toLowerCase();
    const engineId = ENGINE_ALIASES[rawEngine] || rawEngine;
    const payload: Record<string, any> = {
      topic: schedule.topic || schedule.name || "Scheduled Daily Short",
      engineId,
      difficulty: "medium",
      durationSeconds: 45,
      delivery: {
        target: schedule.deliveryTarget || "GOOGLE_DRIVE",
        authMode: "USER_OAUTH",
      },
    };

    if (engineId === "quiz") {
      payload.engineMode = schedule.quizMode;
      payload.quizContext = {
        quizMode: schedule.quizMode,
        countryCode: schedule.countryCode,
        topics: schedule.topics || [],
        totalQuestions: schedule.totalQuestions || 6,
        allocationStrategy: "EQUAL",
      };
    }

    return payload;
  }

  /**
   * Creates or registers a new schedule in Firestore.
   */
  static async createSchedule(
    definition: Omit<ScheduleDefinition, "scheduleId" | "nextRunAt" | "createdAt" | "updatedAt" | "failureCount" | "status">
  ): Promise<ScheduleDefinition> {
    const scheduleId = `sched_${crypto.randomBytes(6).toString("hex")}`;
    const nextRunAt = this.computeNextRunAt(
      definition.time,
      definition.timezone,
      definition.frequency,
      definition.daysOfWeek,
    );

    const schedule: ScheduleDefinition = {
      ...definition,
      scheduleId,
      status: definition.enabled ? "ACTIVE" : "DISABLED",
      nextRunAt,
      failureCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Firestore rejects explicit undefined values (e.g. optional topic/daysOfWeek).
    const firestoreDoc = Object.fromEntries(
      Object.entries(schedule).filter(([, value]) => value !== undefined),
    );

    await db.collection("schedules").doc(scheduleId).set(firestoreDoc);
    return schedule;
  }

  /**
   * Lists schedules owned by a user.
   */
  static async listSchedules(ownerId: string): Promise<ScheduleDefinition[]> {
    const snap = await db.collection("schedules").where("ownerId", "==", ownerId).get();
    return snap.docs.map((doc: any) => ({
      id: doc.id,
      ...doc.data(),
    }));
  }

  /**
   * Atomically claims due schedules to prevent race conditions across server instances.
   * At most one run per schedule per tick; missed slots collapse into a single catch-up run.
   */
  static async claimDueSchedules(maxClaims: number = 5): Promise<ScheduleDefinition[]> {
    const nowMs = Date.now();
    const snapshot = await db.collection("schedules").where("enabled", "==", true).get();

    const due = snapshot.docs
      .map((doc: any) => ({ docId: doc.id, ...(doc.data() as any) }) as ScheduleDefinition & { docId: string })
      .filter(
        (s) =>
          s.status === "ACTIVE" &&
          typeof s.nextRunAt === "string" &&
          Date.parse(s.nextRunAt) <= nowMs,
      );

    const claimed: ScheduleDefinition[] = [];
    const seen = new Set<string>();

    for (const candidate of due) {
      if (claimed.length >= maxClaims) break;
      const scheduleId = candidate.scheduleId || candidate.docId;
      if (seen.has(scheduleId)) continue;
      seen.add(scheduleId);
      const schedule: ScheduleDefinition = { ...candidate, scheduleId };

      const executionId = this.generateExecutionId(schedule.scheduleId, schedule.nextRunAt);

      // Check if this executionId was already claimed for this slot.
      const execDocRef = db.collection("schedule_executions").doc(executionId);
      const isClaimed = await db.runTransaction(async (transaction: any) => {
        const execDoc = await transaction.get(execDocRef);
        if (execDoc.exists) {
          return false;
        }

        transaction.set(execDocRef, {
          executionId,
          scheduleId: schedule.scheduleId,
          ownerId: schedule.ownerId,
          scheduledForUtc: schedule.nextRunAt,
          status: "CLAIMED",
          startedAt: new Date().toISOString(),
        });
        return true;
      });

      if (isClaimed) {
        claimed.push(schedule);
      }
    }

    return claimed;
  }

  /**
   * Executes a claimed schedule: dispatches the engine payload, updates logs and advances nextRunAt.
   */
  static async executeSchedule(
    schedule: ScheduleDefinition,
    controlPlaneUrl: string = process.env.CONTROL_PLANE_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
  ): Promise<void> {
    const executionId = this.generateExecutionId(schedule.scheduleId, schedule.nextRunAt);
    const execDocRef = db.collection("schedule_executions").doc(executionId);
    const schedRef = db.collection("schedules").doc(schedule.scheduleId);

    console.log(`[SchedulerService] Executing Schedule ${schedule.scheduleId} (Execution: ${executionId})...`);

    try {
      const internalSecret = process.env.INTERNAL_API_SECRET_KEY || process.env.CRON_SECRET || "";
      if (!internalSecret) {
        throw new Error("Scheduler dispatch misconfigured: INTERNAL_API_SECRET_KEY / CRON_SECRET not set.");
      }
      const origin = (process.env.APP_ORIGIN || controlPlaneUrl).replace(/\/+$/, "");
      const jobPayload = this.buildJobPayload(schedule);

      const res = await fetch(`${origin}/api/generate-video`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${internalSecret}`,
          "x-factoryos-internal-caller": "SCHEDULER",
          "x-internal-api-secret": internalSecret,
          "x-scheduler-user-id": schedule.ownerId || schedule.userId || "",
        },
        body: JSON.stringify(jobPayload),
      });

      const resData = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (res.status === 429) {
          const nextRunAt = this.nextRunAfter(schedule);
          await schedRef.update({
            status: "PAUSED_QUOTA",
            pauseReason:
              resData.error ||
              resData.message ||
              "Treasury generation entitlement exhausted.",
            nextRunAt,
            updatedAt: new Date().toISOString(),
          });
          await execDocRef.update({
            status: "PAUSED_QUOTA",
            finishedAt: new Date().toISOString(),
            error:
              resData.error ||
              resData.message ||
              "Treasury generation entitlement exhausted.",
          });
          return;
        }
        throw new Error(
          resData.error || `Failed to enqueue generation job (HTTP ${res.status}).`,
        );
      }

      const jobId = resData.jobId || resData.id || resData.videoId;

      // Advance to the next future slot (missed runs collapse into this single run).
      const nextRunAt = this.nextRunAfter(schedule);

      await execDocRef.update({
        jobId,
        status: "COMPLETED",
        finishedAt: new Date().toISOString(),
      });

      await schedRef.update({
        lastRunAt: new Date().toISOString(),
        lastRunStatus: "COMPLETED",
        lastExecutionId: executionId,
        lastJobId: jobId,
        nextRunAt,
        failureCount: 0,
        updatedAt: new Date().toISOString(),
      });

      console.log(`[SchedulerService] Schedule ${schedule.scheduleId} executed successfully. Job ID: ${jobId}. Next run: ${nextRunAt}`);
    } catch (err: any) {
      console.error(`[SchedulerService] Schedule execution failed:`, err.message);

      const nextRunAt = this.nextRunAfter(schedule);

      await execDocRef.update({
        status: "FAILED",
        finishedAt: new Date().toISOString(),
        error: err.message,
      });

      await schedRef.update({
        lastRunAt: new Date().toISOString(),
        lastRunStatus: "FAILED",
        nextRunAt,
        failureCount: (schedule.failureCount || 0) + 1,
        updatedAt: new Date().toISOString(),
      });
    }
  }
}
