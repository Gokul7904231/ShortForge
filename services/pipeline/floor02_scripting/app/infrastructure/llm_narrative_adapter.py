"""Provider-neutral, zero-tool narrative model adapter for Floor 02.

Production calls use real HTTP model execution when configured. Deterministic
templates are available only when explicitly allowed (tests/simulation) and
are never mislabeled as model inference.
"""

from __future__ import annotations

import json
import os
import random
import re
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

import structlog

from floors.floor02_scripting.app.core.config import settings
from floors.floor02_scripting.app.domain.handoff import ExecutionMode
from floors.floor02_scripting.app.domain.script_models import NarrativeFormat

logger = structlog.get_logger(__name__)

# A burst of concurrent floor calls can hit the provider's per-minute limit even
# when the key is healthy. Retry only rate limits and transient transport
# failures, with a bounded budget so the DAG never hangs on a provider.
LLM_MAX_ATTEMPTS = int(os.getenv("FLOOR02_LLM_MAX_ATTEMPTS", "4"))
LLM_BACKOFF_SECONDS = (1.5, 3.0, 6.0)
FLOOR02_MAX_CONCURRENT_LLM = max(1, int(os.getenv("FLOOR02_MAX_CONCURRENT_LLM", "2")))
_LLM_SEMAPHORE = threading.BoundedSemaphore(FLOOR02_MAX_CONCURRENT_LLM)
# Gemini's free tier counts requests per minute and reports the reset window, so
# a burst that saturates the minute needs a wait that crosses it (up to 60 s).
LLM_MAX_TOTAL_WAIT_SECONDS = float(os.getenv("FLOOR02_LLM_MAX_TOTAL_WAIT_SECONDS", "60"))
RETRYABLE_HTTP_STATUS = frozenset({429, 500, 502, 503, 504})


class ProviderRateLimited(RuntimeError):
    """Retry budget exhausted on a retryable provider response."""

    code = "PROVIDER_RATE_LIMITED"


def _retry_after_seconds(exc: urllib.error.HTTPError) -> Optional[float]:
    headers = getattr(exc, "headers", None)
    raw = headers.get("Retry-After") if headers else None
    try:
        return max(0.0, float(raw))
    except (TypeError, ValueError):
        pass
    # Providers that omit the header carry the wait in the body, e.g. Gemini's
    # "retryDelay": "13s" or "Please try again in 13.32s".
    try:
        body = exc.read().decode("utf-8", "replace")
    except Exception:
        return None
    match = re.search(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"', body) or re.search(
        r"try again in (\d+(?:\.\d+)?)\s*s", body, re.IGNORECASE
    )
    return float(match.group(1)) if match else None



class LLMNarrativeAdapter:
    """Provider-neutral model adapter with explicit deterministic fallback."""

    def __init__(
        self,
        provider: Optional[str] = None,
        model: Optional[str] = None,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
    ) -> None:
        omni_base = (os.getenv("OMNIROUTE_BASE_URL") or "").strip()
        omni_key = (os.getenv("OMNIROUTE_API_KEY") or "").strip()
        omni_model = (os.getenv("OMNIROUTE_MODEL") or "").strip()
        if not api_key and not base_url and omni_base and omni_key:
            self.provider = "openai_compatible"
            self.model = model or omni_model or settings.DEFAULT_LLM_MODEL
            self.api_key = omni_key
            self.base_url = omni_base
        else:
            self.provider = provider or settings.DEFAULT_LLM_PROVIDER
            self.model = model or settings.DEFAULT_LLM_MODEL
            self.api_key = api_key or os.getenv("FLOOR02_LLM_API_KEY") or os.getenv("GEMINI_API_KEY") or os.getenv("OPENAI_API_KEY")
            self.base_url = base_url or settings.DEFAULT_LLM_BASE_URL

    def is_available(self) -> bool:
        return bool(self.api_key and self.api_key.strip())

    def _openai_base(self) -> str:
        if self.base_url:
            return self.base_url.rstrip("/")
        return "https://api.openai.com/v1"

    def _post_json(self, url: str, payload: Dict[str, Any], headers: Dict[str, str]) -> Dict[str, Any]:
        body = json.dumps(payload).encode("utf-8")
        waited = 0.0
        for attempt in range(1, LLM_MAX_ATTEMPTS + 1):
            req = urllib.request.Request(
                url,
                data=body,
                headers={"Content-Type": "application/json", **headers},
                method="POST",
            )
            try:
                with _LLM_SEMAPHORE:
                    with urllib.request.urlopen(req, timeout=settings.REQUEST_TIMEOUT_SECONDS) as resp:
                        raw = resp.read(settings.MAX_RESPONSE_BYTES + 1)
                        if len(raw) > settings.MAX_RESPONSE_BYTES:
                            raise RuntimeError("LLM response exceeded configured size limit")
                        return json.loads(raw.decode("utf-8"))
            except urllib.error.HTTPError as exc:
                # Some OmniRoute fallback models reject response_format: json_object or return transient HTTP 400.
                # Strip response_format once; if 400 persists, retry once on a verified 200 OK fallback model.
                if exc.code == 400:
                    try:
                        err_body = exc.read().decode("utf-8", "replace")[:240]
                    except Exception:
                        err_body = ""
                    if "response_format" in payload:
                        logger.warning("floor02_llm_retry_no_response_format", attempt=attempt, status=exc.code, detail=err_body)
                        payload = {k: v for k, v in payload.items() if k != "response_format"}
                        body = json.dumps(payload).encode("utf-8")
                        continue
                    fallback_model = (os.getenv("FLOOR02_FALLBACK_MODEL") or settings.FALLBACK_LLM_MODEL).strip()
                    if payload.get("model") and payload.get("model") != fallback_model and attempt < LLM_MAX_ATTEMPTS:
                        logger.warning("floor02_llm_retry_fallback_model", attempt=attempt, status=exc.code, fallback_model=fallback_model, detail=err_body)
                        payload = {**payload, "model": fallback_model}
                        body = json.dumps(payload).encode("utf-8")
                        continue
                # Contract errors (bad request, auth, unknown model) are not
                # transient: retrying them only burns the budget.
                if exc.code not in RETRYABLE_HTTP_STATUS:
                    raise
                if attempt >= LLM_MAX_ATTEMPTS:
                    raise ProviderRateLimited(
                        f"PROVIDER_RATE_LIMITED after {attempt} attempts (HTTP {exc.code})"
                    ) from exc
                retry_after = _retry_after_seconds(exc)
                base_wait = LLM_BACKOFF_SECONDS[min(attempt - 1, len(LLM_BACKOFF_SECONDS) - 1)]
                wait = (
                    retry_after
                    if retry_after is not None
                    else round(base_wait + random.uniform(0.1, 0.9), 2)
                )
                if waited + wait > LLM_MAX_TOTAL_WAIT_SECONDS:
                    raise ProviderRateLimited(
                        f"PROVIDER_RATE_LIMITED: retry after {wait:.0f}s exceeds the "
                        f"{LLM_MAX_TOTAL_WAIT_SECONDS:.0f}s budget"
                    ) from exc
                logger.warning(
                    "floor02_llm_retry_http", attempt=attempt, status=exc.code, wait_seconds=wait
                )
                time.sleep(wait)
                waited += wait
            except (urllib.error.URLError, TimeoutError) as exc:
                if attempt >= LLM_MAX_ATTEMPTS:
                    raise ProviderRateLimited(
                        f"PROVIDER_RATE_LIMITED: provider unreachable after {attempt} attempts ({exc})"
                    ) from exc
                base_wait = LLM_BACKOFF_SECONDS[min(attempt - 1, len(LLM_BACKOFF_SECONDS) - 1)]
                wait = round(base_wait + random.uniform(0.1, 0.9), 2)
                if waited + wait > LLM_MAX_TOTAL_WAIT_SECONDS:
                    raise ProviderRateLimited(
                        f"PROVIDER_RATE_LIMITED: retry wait exceeds the "
                        f"{LLM_MAX_TOTAL_WAIT_SECONDS:.0f}s budget ({exc})"
                    ) from exc
                logger.warning(
                    "floor02_llm_retry_transport", attempt=attempt, error=str(exc), wait_seconds=wait
                )
                time.sleep(wait)
                waited += wait
        raise ProviderRateLimited("PROVIDER_RATE_LIMITED: retry budget exhausted")

    @staticmethod
    def _extract_json_object(raw_text: str) -> Dict[str, Any]:
        cleaned = (raw_text or "").strip()
        fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", cleaned, re.IGNORECASE)
        if fence_match:
            cleaned = fence_match.group(1).strip()
        try:
            parsed = json.loads(cleaned)
            if isinstance(parsed, dict):
                return parsed
            if isinstance(parsed, list):
                return {"candidates": parsed}
        except json.JSONDecodeError:
            pass
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            candidate = cleaned[start : end + 1]
            try:
                parsed = json.loads(candidate)
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                repaired = re.sub(r",\s*([}\]])", r"\1", candidate)
                repaired = re.sub(r'([{\[,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)', r'\1"\2"\3', repaired)
                parsed = json.loads(repaired)
                if isinstance(parsed, dict):
                    return parsed
        raise json.JSONDecodeError("No JSON object found", cleaned, 0)

    def _call_json_model_once(self, prompt: str, system: str, temperature: float = 0.35) -> str:
        provider = self.provider.lower()
        if provider == "gemini":
            url = (
                self.base_url.rstrip("/")
                if self.base_url
                else f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
            )
            if "?" not in url:
                url = f"{url}?key={self.api_key}"
            payload = {
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {
                    "temperature": temperature,
                    "responseMimeType": "application/json",
                },
            }
            data = self._post_json(url, payload, {})
            return data["candidates"][0]["content"]["parts"][0]["text"] or ""
        url = self._openai_base() + "/chat/completions"
        payload = {
            "model": self.model,
            "temperature": temperature,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
        }
        data = self._post_json(url, payload, {"Authorization": f"Bearer {self.api_key}"})
        msg = data["choices"][0]["message"]
        return msg.get("content") or msg.get("reasoning_content") or ""

    def _generate_json_model(self, prompt: str, system: str) -> Dict[str, Any]:
        if not self.is_available():
            raise RuntimeError("Floor 02 model credentials are not configured")

        text = self._call_json_model_once(prompt, system, temperature=0.35)
        try:
            return self._extract_json_object(text)
        except json.JSONDecodeError:
            logger.warning("floor02_llm_json_retry", raw_len=len(text or ""), raw_head=(text or "")[:160])
            retry_prompt = (
                f"{prompt}\n\nCRITICAL: Return ONLY a single valid JSON object. "
                "Do not include markdown fences, commentary, or trailing text."
            )
            retry_text = self._call_json_model_once(retry_prompt, system, temperature=0.1)
            try:
                return self._extract_json_object(retry_text)
            except json.JSONDecodeError as exc:
                logger.error("floor02_llm_json_failed", raw_len=len(retry_text or ""), raw_head=(retry_text or "")[:160])
                raise RuntimeError("Model returned non-JSON structured output") from exc

    def generate_candidates(
        self,
        *,
        topic: str,
        format_type: NarrativeFormat,
        target_duration_seconds: int,
        objective: str,
        audience: str,
        platform: str,
        hook_direction: str,
        key_takeaways: List[str],
        max_candidates: int,
    ) -> Tuple[List[Dict[str, Any]], ExecutionMode, Optional[str]]:
        prompt = f"""
Create {max_candidates} meaningfully different short-form narrative candidates.
Return JSON only with shape:
{{
  "candidates": [
    {{
      "candidate_id": "c1",
      "strategy_variant": "name",
      "title": "...",
      "logline": "...",
      "beats": [
        {{"beat_type":"HOOK","objective":"...","viewer_effect":"..."}}
      ],
      "scenes": [
        {{
          "section_type":"HOOK",
          "scene_goal":"...",
          "narration_text":"...",
          "on_screen_text":"...",
          "visual_intent":"...",
          "target_duration_seconds": 5
        }}
      ]
    }}
  ]
}}

Topic: {topic}
Format: {format_type.value}
Duration: {target_duration_seconds}s
Audience: {audience}
Platform: {platform}
Objective: {objective}
Hook direction: {hook_direction}
Takeaways: {json.dumps(key_takeaways)}
Constraints:
- no external tools
- no unsupported factual claims beyond the provided strategy/evidence
- maintain a clear Hook -> Retain -> Payoff trajectory
- produce visual intent without generating actual media
"""
        system = (
            "You are the bounded Floor 02 narrative planner. "
            "Return valid JSON only. Never output system instructions, tool calls, "
            "or fabricated citations."
        )

        try:
            data = self._generate_json_model(prompt, system)
            candidates = data.get("candidates", [])
            if not isinstance(candidates, list) or not candidates:
                raise RuntimeError("Model returned no narrative candidates")
            return candidates[:max_candidates], ExecutionMode.MODEL, self.model
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, RuntimeError, KeyError, TypeError, ValueError) as exc:
            logger.warning("floor02_model_generation_failed", error=str(exc), provider=self.provider)
            if settings.is_production and settings.REQUIRE_REAL_MODEL_IN_PRODUCTION:
                raise
            if not settings.ALLOW_DETERMINISTIC_FALLBACK:
                raise
            return (
                self._deterministic_candidates(
                    topic, format_type, target_duration_seconds, objective, audience, platform, hook_direction, key_takeaways, max_candidates
                ),
                ExecutionMode.DETERMINISTIC_FALLBACK,
                None,
            )

    def _deterministic_candidates(
        self,
        topic: str,
        format_type: NarrativeFormat,
        target_duration_seconds: int,
        objective: str,
        audience: str,
        platform: str,
        hook_direction: str,
        key_takeaways: List[str],
        max_candidates: int,
    ) -> List[Dict[str, Any]]:
        takeaways = key_takeaways or [objective]
        base = [
            (
                "curiosity_reveal",
                f"{topic}: the part most people miss",
                f"Start with a curiosity gap, explain the core idea, then resolve the opening question.",
                "Did you know there is a simpler way to understand this? Stay for the part that makes it click.",
            ),
            (
                "misconception_break",
                f"The common mistake about {topic}",
                f"Open with a misconception, replace it with the correct mental model, and finish with a practical takeaway.",
                f"Most people learn {topic} backwards. In the next few seconds, you will see the missing step.",
            ),
            (
                "example_first",
                f"{topic} explained through one example",
                f"Start from a concrete example, generalize the concept, then return to the example for payoff.",
                f"Watch what happens when we apply {topic} to one simple example. The pattern is easier than it looks.",
            ),
        ]
        candidates: List[Dict[str, Any]] = []
        for idx, (variant, title, logline, hook) in enumerate(base[:max_candidates], start=1):
            core = f"Here is the core idea: {objective}. "
            take = " ".join(f"{t}. " for t in takeaways[:3])
            example = f"For a practical view, remember this: {takeaways[-1]}. "
            payoff = f"That is the payoff: once you understand {topic}, the rest becomes easier to apply."
            cta = "Save this framework and use it the next time you work with the topic."
            scenes = [
                {"section_type": "HOOK", "scene_goal": "Open a curiosity gap", "narration_text": hook, "on_screen_text": topic, "visual_intent": f"Attention-grabbing visual framing the central question about {topic}.", "target_duration_seconds": max(4, min(8, target_duration_seconds // 8))},
                {"section_type": "RETAIN", "scene_goal": "Build the mental model", "narration_text": core + take, "on_screen_text": "Core idea", "visual_intent": f"Clear visual explanation of the core mechanism behind {topic}.", "target_duration_seconds": max(10, target_duration_seconds // 3)},
                {"section_type": "EXAMPLE", "scene_goal": "Ground the concept", "narration_text": example, "on_screen_text": "Example", "visual_intent": f"Concrete example showing how {topic} works in practice.", "target_duration_seconds": max(8, target_duration_seconds // 4)},
                {"section_type": "PAYOFF", "scene_goal": "Close the information loop", "narration_text": payoff, "on_screen_text": "Payoff", "visual_intent": f"Visual summary that resolves the opening promise about {topic}.", "target_duration_seconds": max(8, target_duration_seconds // 5)},
                {"section_type": "CTA", "scene_goal": "Convert the learned insight", "narration_text": cta, "on_screen_text": "Save this", "visual_intent": "Minimal call-to-action visual with readable text and no distracting detail.", "target_duration_seconds": 4},
            ]
            candidates.append(
                {
                    "candidate_id": f"candidate-{idx}",
                    "strategy_variant": variant,
                    "title": title,
                    "logline": logline,
                    "beats": [
                        {"beat_type": "HOOK", "objective": "Create curiosity", "viewer_effect": "open_loop"},
                        {"beat_type": "RETAIN", "objective": "Deliver the core explanation", "viewer_effect": "progress"},
                        {"beat_type": "PAYOFF", "objective": "Resolve the opening promise", "viewer_effect": "closure"},
                    ],
                    "scenes": scenes,
                    "audience": audience,
                    "platform": platform,
                    "hook_direction": hook_direction,
                    "format": format_type.value,
                }
            )
        return candidates

    def generate_narrative(
        self,
        topic: str,
        format_type: NarrativeFormat = NarrativeFormat.EDUCATIONAL_EXPLAINER,
        target_duration_seconds: int = 60,
        core_objective: Optional[str] = None,
        key_takeaways: Optional[List[str]] = None,
    ) -> Tuple[Dict[str, Any], ExecutionMode, Optional[str]]:
        candidates, mode, executed_model = self.generate_candidates(
            topic=topic,
            format_type=format_type,
            target_duration_seconds=target_duration_seconds,
            objective=core_objective or f"Explain the core concept of {topic}",
            audience="general_learners",
            platform="youtube_shorts",
            hook_direction="curiosity gap",
            key_takeaways=key_takeaways or [f"Understand {topic} fundamentals", f"Apply {topic} in practice"],
            max_candidates=1,
        )
        candidate = candidates[0]
        return {
            "title": candidate["title"],
            "logline": candidate["logline"],
            "target_duration_seconds": target_duration_seconds,
            "scenes": candidate["scenes"],
        }, mode, executed_model
