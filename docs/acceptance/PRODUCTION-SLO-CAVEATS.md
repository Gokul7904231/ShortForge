# Production SLO Caveats (Honest Bounds)

1. **Fleet Reliability (`f1000b`):** `99.7%` statistical lower bound (Rule of Three), **not** `99.9%`.
2. **Host Wall-Clock Availability:** Running on a sleeping free-tier InstaBox (`box1`) does **not** provide `99.9%` wall-clock availability.
3. **Google AI Rate Limits:** Free-tier quota is `15 RPM` / `1,500 RPD`; multi-provider fallback (`Groq`, `OpenRouter`, `Pollinations`, `HuggingFace`) is active.
4. **Vercel Hobby Timeout Ceiling:** `30s` serverless execution ceiling is respected via asynchronous mission dispatch (`POST /api/generate-video` → `202 Accepted` → `box1` orchestrator).
