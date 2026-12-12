"""Topic dedupe policy: regenerable content may reuse a topic, documentaries may not."""

import pytest

from floor01_strategy.app.core.exceptions import DuplicateTopicError
from floor01_strategy.app.domain.handoff import Floor01Input, HandoffStatus, ResearchContext
from floor01_strategy.app.infrastructure.memory_store import StrategyMemoryStore
from floor01_strategy.app.pipeline import Floor01Pipeline

DUPLICATE_TOPIC = "India Geography & Culture Quiz"


def _seed_memory(tmp_path) -> StrategyMemoryStore:
    memory = StrategyMemoryStore(storage_path=str(tmp_path / "memory.json"))
    memory.clear()
    memory.add_record(DUPLICATE_TOPIC, "plan-1")
    return memory


def _evidence() -> ResearchContext:
    return ResearchContext(
        passport_id="pasp_dedupe_test",
        mission_id="mis_dedupe_test",
        integrity_verified=True,
        confidence=0.9,
        source_count=3,
        verified_claim_count=2,
    )


def test_quiz_regeneration_allows_duplicate_topic(tmp_path):
    pipeline = Floor01Pipeline(memory_store=_seed_memory(tmp_path))
    inp = Floor01Input(
        topic_query=DUPLICATE_TOPIC,
        research_context=_evidence(),
        topic_dedupe="allow",
    )

    payload = pipeline.execute(inp, strict_rejection=True)

    assert payload.handoff_status != HandoffStatus.REJECTED


def test_documentary_strict_dedupe_rejects_duplicate_topic(tmp_path):
    pipeline = Floor01Pipeline(memory_store=_seed_memory(tmp_path))
    inp = Floor01Input(topic_query=DUPLICATE_TOPIC, research_context=_evidence())

    assert inp.topic_dedupe == "strict"

    with pytest.raises(DuplicateTopicError) as exc_info:
        pipeline.execute(inp, strict_rejection=True)

    assert exc_info.value.matched_topic == DUPLICATE_TOPIC
