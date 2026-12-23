---
status: FUTURE_CONCEPT
ship_now: false
codename: Ovi
horizon: post-v1
priority: flagship
aliases: [Ovi, Overseer Drop-In]
tags: [flagship-concept, ovi, drop-in, overseer, voice-ux, cross-platform]
---

# Ovi — Overseer Drop-In

> [!abstract] The product bet in one sentence
> Ovi turns the ShortForge Overseer from a dashboard you visit into a pocket-sized companion that lives on your Windows desktop and Android home screen: say **"Hey Ovi"**, snap what you are looking at, approve one voice-first pitch, and get a fail-closed F07-verified vertical short without babysitting a render farm.

> [!tip] Why it stands out
> Ovi is not another chat wrapper. It collapses the entire F00–F07 factory into three low-friction moments — **capture, approve, receive** — while keeping ShortForge's real differentiators intact: deterministic floors, live worker telemetry, local-first economics, and evidence-pinned answers from `shortforge-server` instead of LLM guesses.

> [!warning] Future concept only — do not ship yet
> `status: FUTURE_CONCEPT`, `ship_now: false`, `horizon: post-v1`. This note is a product and architecture sketch for the Horizon Lab. It is not an implementation plan, does not change current F00–F07 authority, and must not be cited as evidence that any Ovi surface exists today. Any move to build requires a separate approved decision and spec.

## 1. Companion Identity — "Ovi"

- **Wake name:** a short, pet-like identity — **"Hey Ovi"** — used consistently in the pill bar, Android overlay, notifications, and voice prompts.
- **Micro-EMO OLED face:** a **40px floating face** that acts as the always-visible status glyph for the whole factory. It uses the same **Bézier eyelid + spring physics** as `OverseerMotionEngine.ts`, so its blink, squint, and bounce feel like the canonical Overseer rather than a separate mascot.
- **Real factory state, not a mood ring:**

| Face state | Meaning |
| :--- | :--- |
| `curious` | Idle and ready; waking on voice or tap, burning zero idle tokens |
| `listening` | Push-to-talk capture is active or a follow-up question is open |
| `rendering` | F06 render is running; progress comes from live worker telemetry |
| `emerald F07 pass` | Physical verification passed and the MP4 is ready to drag out or deliver |
| `amber / red error` | Verifier rejection, worker failure, or quota/economic block |

- The face is a passive projection of real state. It never predicts success before F07 returns PASS, and it never hides an amber or red condition behind a happy animation.

## 2. Collapse-to-Pill UX (Windows + Android)

> [!tip] One window when you want it, one pill when you do not
> The dashboard remains the full control room. The pill is the everyday surface: **always-on-top, dark-glass, compact, and explicit** about when it is recording or spending.

- **Undock / Drop-In icon:** clicking the Undock/Drop-In control collapses the full dashboard into a **dark-glass floating pill bar** that stays above normal windows.
- **Windows:** a lightweight **Tauri shell** owns the always-on-top pill, micro-EMO face, global push-to-talk binding, and drag-out target.
- **Android:** a `SYSTEM_ALERT_WINDOW` overlay pill with the same visual language and interaction model.
- **Input:** push-to-talk **STT** for requests and approvals; **TTS** for replies, hook playback, and confirmations. Voice is the default, tapping is always available.
- **Economics:** **zero 24/7 idle token burn**. Idle means no LLM session, no streaming inference, and no polling loop with paid model calls; the pill wakes on an explicit press, tap, or local wake word and returns to a dormant listening state afterward.

## 3. "Snap-to-Short" + Trend Gap Radar

- **Explicit single-action capture:** the user triggers one capture of the **active URL**, selected **text**, or a **single 1-frame screenshot**. Capture is user-initiated every time — **zero continuous screen spying**, no rolling recorder, and no background OCR of unrelated windows.
- **Immediate trend check:** **F00 Analyst** runs a fast **2-second saturation check** before pitching any angles, returning a clear market signal:
  - `LOW SATURATION · FIRST-MOVER` — an opening exists; propose angle options that exploit the gap.
  - `CROWDED TOPIC` — the topic is saturated; propose a sharper differentiator or pivot instead of pushing the same take.
- **Angle pitch:** only after the saturation signal does Ovi propose a small set of concrete angles. The user hears why each angle fits the gap rather than receiving an unfiltered list of generic hooks.

## 4. 3-Question Voice Producer Interview

Ovi keeps creative control in the creator's voice and spends compute only after explicit approval. It asks at most three producer questions:

1. **Q1 — Engine fit.** Ovi suggests trending and best-fit **Content Engines from the 11 v1 engines** — including **News, Coding, Quiz, Facts, Psychology**, and the rest of the v1 catalog — explaining the tradeoff in one short spoken sentence.
2. **Q2 — Hook approval.** Ovi reads the drafted **F02 hook over TTS** and waits for an explicit **voice or tap approval** before any expensive compute, render reservation, or fleet dispatch is allowed.
3. **Q3 — Micro X-Ray proof strip.** While the user keeps browsing, Ovi shrinks into a live **Micro X-Ray** strip showing **F00–F07** states plus real **worker status** (`shortforge-server`, active fleet nodes, Merkle cache hits / dirty shards, F07 verdict). The strip is glanceable proof, not a dashboard takeover.

## 5. Evidence-Pinned Truth Bar (`CLAIM <= EVIDENCE`)

> [!warning] Hard rule: no ungrounded confidence
> Every answer in the Truth Bar must satisfy **`CLAIM <= EVIDENCE`**. If ShortForge cannot retrieve evidence for a claim, Ovi says it does not know or shows the missing evidence — it does not fill the gap with a plausible LLM guess.

- **What it answers:** any factory, quota, cost, job, worker, or failure question — what is rendering, why did F07 reject, which workers are active, what did the last run cost, is quota available, what failed and what evidence supports that diagnosis.
- **Where it reads from:** live **`shortforge-server`** state, the **Causal Graph**, and physical **F07 receipts** (including `shortforge-verify` output and Ed25519 receipt fields). These are the evidence sources; model prose is only a presentation layer on top.
- **Receipt-aware responses:** a confident "it passed" is allowed only when a verified F07 receipt exists and the user can inspect its digest, verdict, and evidence references. Otherwise the Truth Bar shows the real state: queued, rendering, verifying, failed, or unverified.

## 6. Tier Economics & Delivery Split

> [!abstract] Same fail-closed gate, different execution economics
> Basic and Pro differ in where the work runs and where the verified MP4 goes. They do **not** differ in truth: both tiers must pass **fail-closed F07 verification** — `shortforge-verify` plus an **Ed25519 receipt** — before any upload, publish, or delivery.

| Tier | Execution | Delivery surface | Role |
| :--- | :--- | :--- | :--- |
| **Basic (Free)** | **Local rendering only** — `LOCAL` FFmpeg or `shortforge-worker -mode local` on the user's PC; on Android, pair to the home PC or save the blueprint for later | Local folder + optional user-connected **Google Drive** or **Cloudinary** | Zero-fleet-cost entry point; keeps ShortForge useful offline and on owned hardware |
| **Pro (Cloud)** | **Distributed Go/Rust fleet** + **Voice-Masked Pre-Warm** | **YouTube, TikTok, Google Drive, Cloudinary**, and local download | Removes local compute wait and adds managed delivery destinations |

- **Basic is still verified:** local rendering is not a "draft bypass". If the local artifact fails F07 (wrong geometry, codec, drift, decode smoke, audio level, or temporal motion), Ovi shows the failure and delivers nothing.
- **Pro pre-warm is bounded to delivery work:** Voice-Masked Pre-Warm prepares likely next work while the creator is still deciding, but it cannot publish or bypass the single F07 gate; unapproved work is discarded or retained as non-deliverable draft according to the user's settings.
- **No silent upgrade path:** Ovi must clearly state when a request needs Pro (fleet-scale render or cloud destinations) and ask before spending or dispatching to distributed workers.

## 7. Windows ↔ Android Continuum Handoff + Drag-Out MP4

- **Start on Android by voice:** the user shares a URL or text to the Android overlay, says "Hey Ovi", answers the three producer questions, and can lock the phone.
- **Continue on Windows:** the same mission and job identity appears in the Windows pill and dashboard with live floor and worker state; progress is shared rather than restarted.
- **Drag out the finished artifact:** once F07 returns an **emerald pass** with a real Ed25519 receipt, the user drags the **F07-verified 9:16 MP4** straight out of the Windows pill bar into a folder, editor, or browser upload surface — no hunting through a jobs page or re-encoding a "probably fine" file.
- **Failure stays visible on both surfaces:** a fail-closed rejection shows amber/red on whichever device is active, with the verifier evidence available in the Truth Bar.

## 8. ASCII Architecture Diagram

```text
+--------------------------+     +--------------------------+     +--------------------------+
| Ovi Pill (Win / Android) | --> | Snap-to-Short (1 action) | --> | F00 2s Trend Gap Radar   |
| "Hey Ovi" + 40px face    |     | URL / text / 1 frame     |     | LOW SATURATION vs        |
| STT + TTS, zero idle burn|     | no continuous spying     |     | CROWDED TOPIC            |
+--------------------------+     +--------------------------+     +--------------------------+
                                                                          |
                                                                          | bars choose angles
                                                                          |
+--------------------------+     +--------------------------+     +--------------------------+
| 3-Q Voice Producer       | <-- | F01-F05 Script + Timeline| <-- | Q2 F02 Hook TTS Approval |
| Q1 engine Q2 hook Q3 XRay|     | F00-F07 Micro X-Ray strip|     | explicit voice / tap     |
+--------------------------+     +--------------------------+     +--------------------------+
             |
             | Basic: LOCAL FFmpeg / shortforge-worker -mode local
             | Pro: Go/Rust fleet + Voice-Masked Pre-Warm
             |
+--------------------------+     +--------------------------+     +--------------------------+
| F06 Render               | --> | F07 Fail-Closed Verify   | --> | Delivery                 |
| Basic: user PC / Android |     | shortforge-verify +      |     | Basic: local folder +    |
| Pro: distributed fleet   |     | Ed25519 receipt (BOTH)   |     |   optional Drive/Cloud   |
+--------------------------+     +--------------------------+     | Pro: YouTube / TikTok /  |
                                                                  | Drive / Cloudinary / MP4 |
                                                                  +--------------------------+
                                                                          |
                                                                          | drag-out verified MP4
                                                                          |
                                                                  +--------------------------+
                                                                  | Evidence-Pinned Truth Bar|
                                                                  | CLAIM <= EVIDENCE        |
                                                                  | shortforge-server +      |
                                                                  | Causal Graph + F07       |
                                                                  +--------------------------+
```

## Related notes

- [Flagship Future Concepts — Horizon Lab](./INDEX.md)
- [ShortForge OKF Vault Index](../index.md)
- [Overseer Role Charter](../hierarchy/overseer.md)
- [ShortForge Architecture](../architecture.md)
