# Local Lean Profile & Minimum Service Set (F01–F07)

## Lean Dev Commands (Root)
- `npm run dev:lean` — Starts Next.js (`apps/web` on `:3000`) + F01 (`:8101`), F02 (`:8102`), F03 (`:8103`) only.
- `npm run dev:voice` — Starts local Kokoro ONNX TTS (`tts_api:app` on `127.0.0.1:8200`) on demand with `ORT_INTRA_OP_THREADS=2`.
- `npm run dev:floors` — Starts F01–F03 (`--with-voice` includes Kokoro).

## Lazy Boot Flags (Dev Default: OFF)
- `ENABLE_BOOT_PROVIDER_DISCOVERY=true` — Re-enables eager boot `ProviderDiscovery.discoverAll()` sweep in dev.
- `ENABLE_BOOT_VOICE_DIAGNOSTICS=true` — Re-enables `Supertonic.preloadModel()` + `VoiceDoctor.runDiagnostics()` at boot.
- `KOKORO_LAZY_START=true` — Allows `KokoroVoiceEngine` to spawn `tts_api:app` on demand in non-production when `127.0.0.1:8200` is down. Production (`NODE_ENV=production`) never spawns Python processes.

## Minimum Service Set for Full F01–F07 Run
1. `apps/web` (`:3000`) — Control Plane, F04–F07 in-process, `TaskDAGExecutor`.
2. `floor01_strategy` (`127.0.0.1:8101`) — Strategy & Intelligence (`/v1/plan`).
3. `floor02_scripting` (`127.0.0.1:8102`) — Scripting.
4. `floor03_asset_realization` (`127.0.0.1:8103`) — Asset Realization.
5. `tts_api:app` (`127.0.0.1:8200`) — Kokoro ONNX TTS (when `KOKORO_TTS_URL` is set; run `npm run dev:voice` or set `KOKORO_LAZY_START=true`).
