import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/auth";
import { wakeFleetCascade } from "@/lib/instabox/wake-client";

const DEBOUNCE_WINDOW_MS = 30_000;
let lastPrewarmAt = 0;

export async function POST(request: NextRequest) {
  try {
    await verifySession(request);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = Date.now();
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
