import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/auth";
import { isAdminUser } from "@/lib/auth/roles";
import { wakeFleetCascade } from "@/lib/instabox/wake-client";

const DEBOUNCE_WINDOW_MS = 30_000;
const USER_RATE_WINDOW_MS = 60_000;
const USER_MAX_REQUESTS = 5;
let lastPrewarmAt = 0;
const userRequests = new Map<string, number[]>();

export async function POST(request: NextRequest) {
  let user: any;
  try {
    ({ user } = await verifySession(request));
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = Date.now();
  if (!isAdminUser(user?.role)) {
    const uid = String(user?.uid || "unknown");
    const history = (userRequests.get(uid) || []).filter((t) => now - t < USER_RATE_WINDOW_MS);
    if (history.length >= USER_MAX_REQUESTS) {
      return NextResponse.json(
        { error: "Too many prewarm requests. Please wait before retrying.", code: "RATE_LIMITED" },
        { status: 429 },
      );
    }
    history.push(now);
    userRequests.set(uid, history);
  }

  if (now - lastPrewarmAt < DEBOUNCE_WINDOW_MS) {
    return NextResponse.json(
      { ok: true, debounced: true, retryAfterMs: DEBOUNCE_WINDOW_MS - (now - lastPrewarmAt) },
      { status: 200 },
    );
  }

  lastPrewarmAt = now;
  void wakeFleetCascade({ healthTimeoutMs: 2500, peerTimeoutMs: 1500 }).catch(() => {});

  return NextResponse.json({ ok: true, status: "prewarming" }, { status: 202 });
}
