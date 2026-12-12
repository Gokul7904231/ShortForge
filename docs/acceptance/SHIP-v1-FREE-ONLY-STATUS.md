# SHIP v1 — Free-Only Status

Living record of decisions that constrain the free-tier v1 release. Each entry states the
behaviour that ships and the reason it exists, so later changes can be judged against it.

## Topic de-duplication policy (2026-12-12)

F01 (`floor01_strategy`) rejects a topic whose hybrid similarity to a stored memory record is
>= `FLOOR01_SIMILARITY_REJECTION_THRESHOLD` (default `0.75`). Up to now that rejection was
unconditional, so a fixed-string topic — a country quiz, for example — could be planned once
and never again.

Shipping behaviour:

| Content | `topic_dedupe` | Duplicate topic |
|---|---|---|
| Quiz / educational shorts (`QUIZ_SHORTS`, `EDUCATION_SHORTS`) | `allow` | Re-planned; memory match is recorded as `SIMILAR_TO_MEMORY` |
| Documentary and every other mission | `strict` (default) | Rejected with `DuplicateTopicError` |

- The mission spec may override the default in either direction with
  `configuration.content.topicDedupe: "allow" | "strict"`; an unrecognised value is ignored.
- The Overseer resolves the hint (`lib/topic-dedupe.ts`) and sends it to F01 as
  `topic_dedupe`; F01 honours `allow` by treating a memory hit as similar, not duplicate.
- Rationale: de-duplication exists to stop the same documentary being published twice, not to
  stop a creator regenerating a quiz for the same country. Strict remains the fail-closed
  default, so no existing mission changes behaviour.
- The overlay does not offer "Retry render" when the failure is a duplicate-topic rejection or
  any other `retryable: false` response; it asks for a different topic instead
  (`lib/job-failure.ts`).

Evidence: `services/pipeline/floor01_strategy/tests/unit/test_topic_dedupe_policy.py`,
`apps/web/factoryos/tests/topic-dedupe-policy.test.ts`,
`apps/web/factoryos/tests/job-failure.test.ts`.
