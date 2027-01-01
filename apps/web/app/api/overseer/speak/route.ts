import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_KOKORO_URL = "http://127.0.0.1:8200";
const KOKORO_TIMEOUT_MS = 30000;

export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const voice = typeof body?.voice === "string" && body.voice.trim() ? body.voice.trim() : "af_heart";

  if (!text) {
    return NextResponse.json(
      { success: false, error: "Missing required parameter: text" },
      { status: 400 }
    );
  }
  if (text.length > 4000) {
    return NextResponse.json(
      { success: false, error: "text exceeds 4000 characters" },
      { status: 400 }
    );
  }
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(voice)) {
    return NextResponse.json(
      { success: false, error: "Invalid voice identifier" },
      { status: 400 }
    );
  }

  const kokoroUrl = (process.env.KOKORO_TTS_URL || DEFAULT_KOKORO_URL).replace(/\/$/, "");
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), KOKORO_TIMEOUT_MS);

  try {
    const upstream = await fetch(`${kokoroUrl}/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice }),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!upstream.ok) {
      let detail = `Kokoro TTS returned HTTP ${upstream.status}`;
      try {
        const errJson = await upstream.json();
        if (errJson?.detail) detail = typeof errJson.detail === "string" ? errJson.detail : JSON.stringify(errJson.detail);
      } catch {
        // non-JSON upstream error body; keep status message
      }
      return NextResponse.json({ success: false, error: detail }, { status: 502 });
    }

    const payload = await upstream.json();
    if (typeof payload?.wav_b64 !== "string" || payload.wav_b64.length === 0) {
      return NextResponse.json(
        { success: false, error: "Kokoro TTS response did not include wav_b64" },
        { status: 502 }
      );
    }

    const wav = Buffer.from(payload.wav_b64, "base64");
    if (wav.length === 0) {
      return NextResponse.json(
        { success: false, error: "Kokoro TTS returned empty audio" },
        { status: 502 }
      );
    }

    return new Response(new Uint8Array(wav), {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": String(wav.length),
        "Cache-Control": "no-store",
        "X-Overseer-TTFA-Ms": String(Date.now() - startedAt),
        "X-Overseer-Voice": voice,
      },
    });
  } catch (err: any) {
    const isTimeout = err?.name === "AbortError";
    return NextResponse.json(
      {
        success: false,
        error: isTimeout
          ? `Kokoro TTS timed out after ${KOKORO_TIMEOUT_MS}ms`
          : `Kokoro TTS unreachable at ${kokoroUrl}: ${err?.message || "unknown error"}`,
      },
      { status: isTimeout ? 504 : 502 }
    );
  } finally {
    clearTimeout(timeout);
  }
}
