# SF-TTS-LICENSE-MATRIX — Primary-Source TTS License & German-Gap Decision

**Date:** 2026-12-02  
**Standard:** `CLAIM <= EVIDENCE` (verified from primary `LICENSE`, `MODEL_CARD`, and `VOICES.md` files; zero model downloads performed).

---

## 1. License & Capability Matrix

| Model | Weights license | Code license | Commercial OK? | CPU viable? | Languages | `de`? | `pt`? | Primary Source URL |
|---|---|---|---|---|---|---|---|---|
| **Kokoro-82M** | Apache-2.0 | Apache-2.0 | Yes | Yes (ONNX) | 9 (`en-US`, `en-GB`, `es`, `fr`, `hi`, `it`, `ja`, `zh`, `pt-BR`) | ❌ | ✅ (`pf_dora`, `pm_alex`, `pm_santa`) | [hexgrad/Kokoro-82M VOICES.md](https://huggingface.co/hexgrad/Kokoro-82M/raw/main/VOICES.md) |
| **MOSS-TTS-Nano (~100M / 0.1B)** | **Apache-2.0** | **Apache-2.0** | **Yes** | Yes (claims 4-core CPU, 48 kHz 2-ch) | 20 (`zh`, `en`, `de`, `es`, `fr`, `ja`, `it`, `he`, `ko`, `ru`, `fa`, `ar`, `pl`, `pt`, `cs`, `da`, `sv`, `hu`, `el`, `tr`) | ✅ | ✅ | [OpenMOSS-Team/MOSS-TTS-Nano-100M](https://huggingface.co/OpenMOSS-Team/MOSS-TTS-Nano-100M/raw/main/README.md) · [LICENSE](https://raw.githubusercontent.com/OpenMOSS/MOSS-TTS-Nano/main/LICENSE) |
| **Piper** (`OHF-Voice/piper1-gpl`) | Per-voice dataset licenses (e.g. `de_DE-thorsten-high`: CC0; `pt_BR-faber-medium`: CC0) | **GPL-3.0-or-later** (engine) | Conditional (subprocess isolation + CC0/permissive voice dataset) | Yes (ONNX / CPU) | 50+ | ✅ | ✅ | [de_DE/thorsten MODEL_CARD](https://huggingface.co/rhasspy/piper-voices/raw/main/de/de_DE/thorsten/high/MODEL_CARD) · [pt_BR/faber MODEL_CARD](https://huggingface.co/rhasspy/piper-voices/raw/main/pt/pt_BR/faber/medium/MODEL_CARD) |
| **Supertonic** (`Supertone/supertonic`) | **BigScience Open RAIL-M** | MIT (sample code) | Restricted + attribution + AI-generated disclosure | Yes (ONNX) | Multi-language (see repo; `supertonic-3` unverified separately) | UNVERIFIED (31-lang claim for v3 not fetched from primary v3 card) | UNVERIFIED | [Supertone LICENSE (OpenRAIL-M)](https://huggingface.co/Supertone/supertonic/raw/main/LICENSE) · [supertone-inc/supertonic LICENSE (MIT)](https://raw.githubusercontent.com/supertone-inc/supertonic/main/LICENSE) |
| **OmniVoice** (`k2-fsa`) | **CC-BY-NC** | Apache-2.0 | **NO — rejected** | — | 600+ | — | — | [HuggingFace / k2-fsa](https://huggingface.co/) (weights CC-BY-NC due to Emilia dataset) |
| **Fish S2-Pro / Drama 3** | Research / non-commercial (Fish Audio Research License Agreement) | Codebase separated | **NO (weights)** | GPU | — | — | — | [github.com/fishaudio/fish-speech](https://github.com/fishaudio/fish-speech) |
| **Chatterbox** (Resemble AI) | MIT | MIT | Yes, **but retired Aug 2026** (unmaintained archive) + watermark | GPU-leaning | 23 | UNVERIFIED | UNVERIFIED | [github.com/resemble-ai/chatterbox](https://github.com/resemble-ai/chatterbox) |

---

## 2. Priority Questions (Primary-Source Evidence)

### 1. MOSS-TTS-Nano — Exact Weights & Code License
Both the code repository (`OpenMOSS/MOSS-TTS-Nano`) and the weights model card (`OpenMOSS-Team/MOSS-TTS-Nano-100M`) are licensed under **Apache License, Version 2.0**:
- `OpenMOSS-Team/MOSS-TTS-Nano-100M/raw/main/README.md` frontmatter declares: `license: apache-2.0`, `language:` list of 20 languages including `de` and `pt`.
- `OpenMOSS/MOSS-TTS-Nano/main/LICENSE` is verbatim `Apache License Version 2.0, January 2004`.
- **Verdict:** Commercially safe under Apache-2.0. Remains a viable primary candidate (quality/latency benchmark on box2 still required before production adoption).

### 2. Piper — GPL-3.0 Engine & Commercially-Safe Voices
- **Subprocess vs. linking:** The Piper engine (`OHF-Voice/piper1-gpl`) is **GPL-3.0-or-later**. Importing/linking GPL-3.0 Python bindings in-process creates a derivative work that triggers GPL-3.0 copyleft across the ShortForge worker. Invoking the `piper` CLI binary as an **isolated subprocess** (communicating over `stdin`/`stdout`/temp WAV files or a separate local HTTP boundary) keeps ShortForge's MIT codebase separate, provided any redistributed Piper binary/container retains its GPL-3.0 notices and source offer.
- **Commercially-safe voices (verified via `MODEL_CARD`):**
  - **`de/de_DE/thorsten/high`** (German): Dataset `https://github.com/thorstenMueller/Thorsten-Voice`, **License: CC0** (Public Domain).
  - **`pt/pt_BR/faber/medium`** (Brazilian Portuguese): Dataset `https://github.com/OHF-Voice/voice-datasets`, **License: CC0** (Public Domain).

### 3. Supertonic — OpenRAIL-M Restrictions & Attribution (Verbatim)
From `https://huggingface.co/Supertone/supertonic/raw/main/LICENSE` (`BigScience Open RAIL-M License dated August 18, 2022`):
- **Attribution / Notice Retention (Section 4.d):**
  > `d. You must retain all copyright, patent, trademark, and attribution notices excluding those notices that do not pertain to any part of the Model, Derivatives of the Model.`
  *(Plus Section 4.a/4.b: downstream recipients must be given a copy of the Open RAIL-M License and notice that the Model is subject to paragraph 5 Use-based restrictions.)*
- **Use-Based Restrictions (Attachment A):**
  > `You agree not to use the Model or Derivatives of the Model:`
  > `(a) In any way that violates any applicable national, federal, state, local or international law`
  > `...without expressly and intelligibly disclaiming that the information and/or content is machine generated;`
  > `(f) To defame, disparage or otherwise harass others;`
  > `(g) To impersonate or attempt to impersonate (e.g. deepfakes) others without their consent;`

### 4. Kokoro-82M German Gap & Portuguese Verification
From `https://huggingface.co/hexgrad/Kokoro-82M/raw/main/VOICES.md`:
- **Supported languages (9):** American English, British English, Japanese, Mandarin Chinese, Spanish, French, Hindi, Italian, Brazilian Portuguese. **German is absent.**
- **Brazilian Portuguese voices confirmed:** `pf_dora` (Female, `07e4ff98`), `pm_alex` (Male, `cf0ba8c5`), `pm_santa` (Male, `d4210316`).

---

## 3. Recommendation for Closing the German Gap

Use **MOSS-TTS-Nano-100M** (Apache-2.0) as the primary candidate to benchmark for German (`de`) and keep **Piper (`de_DE-thorsten-high`, CC0 dataset)** as the immediate CPU fallback invoked strictly via **isolated subprocess** (not in-process Python import). This keeps ShortForge's MIT codebase free of GPL-3.0 copyleft contamination and avoids OpenRAIL-M's mandatory machine-generated disclosure and downstream flow-down obligations (Supertonic) as well as CC-BY-NC / research-only rejections (OmniVoice, Fish S2-Pro) and unmaintained archives (Chatterbox). If MOSS-TTS-Nano's German prosody/throughput on box2 fails quality gates, Piper `de_DE-thorsten-high` via subprocess is legally clean for commercial YouTube Shorts monetization today.
