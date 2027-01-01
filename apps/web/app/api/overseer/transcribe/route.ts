import { NextRequest, NextResponse } from "next/server";

const GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIME_PREFIXES = ["audio/webm", "audio/wav", "audio/x-wav", "audio/mp4", "audio/mpeg", "audio/ogg"];

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { error: "GROQ_API_KEY is not configured on the server." },
      { status: 500 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data with an 'audio' file." },
      { status: 400 }
    );
  }

  const audio = formData.get("audio");
  if (!audio || !(audio instanceof File)) {
    return NextResponse.json(
      { error: "Missing 'audio' file in form data." },
      { status: 400 }
    );
  }

  if (audio.size === 0) {
    return NextResponse.json({ error: "Audio file is empty." }, { status: 400 });
  }

  if (audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "Audio file exceeds 25 MB limit." }, { status: 413 });
  }

  const mime = (audio.type || "").split(";")[0].trim().toLowerCase();
  if (mime && !ALLOWED_MIME_PREFIXES.some((p) => mime.startsWith(p))) {
    return NextResponse.json(
      { error: `Unsupported audio MIME type: ${audio.type}` },
      { status: 415 }
    );
  }

  const upstream = new FormData();
  upstream.append("file", audio, audio.name || "dictation.webm");
  upstream.append("model", "whisper-large-v3-turbo");
  upstream.append("language", "en");
  upstream.append("response_format", "json");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  try {
    const res = await fetch(GROQ_TRANSCRIBE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upstream,
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startedAt;

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return NextResponse.json(
        {
          error: `Groq transcription failed (${res.status}).`,
          detail: detail.slice(0, 300),
          latencyMs,
        },
        { status: res.status === 429 ? 429 : 502 }
      );
    }

    const data = (await res.json()) as { text?: string };
    return NextResponse.json({
      text: (data.text || "").trim(),
      latencyMs,
    });
  } catch (err: any) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = err?.name === "AbortError";
    return NextResponse.json(
      {
        error: isAbort
          ? "Transcription request timed out."
          : err?.message || "Transcription request failed.",
        latencyMs,
      },
      { status: isAbort ? 504 : 502 }
    );
  } finally {
    clearTimeout(timeout);
  }
}
