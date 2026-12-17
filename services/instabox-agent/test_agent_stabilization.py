import importlib.util
from pathlib import Path
import urllib.request
import pytest

AGENT_PATH = Path(__file__).resolve().parent / "agent.py"
spec = importlib.util.spec_from_file_location("instabox_agent_mod", AGENT_PATH)
agent = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(agent)


def test_ssrf_blocks_private_and_metadata_ips():
    assert agent.is_ssrf_safe_ip("127.0.0.1") is False
    assert agent.is_ssrf_safe_ip("10.0.0.5") is False
    assert agent.is_ssrf_safe_ip("172.16.0.1") is False
    assert agent.is_ssrf_safe_ip("192.168.1.1") is False
    assert agent.is_ssrf_safe_ip("169.254.169.254") is False
    assert agent.is_ssrf_safe_ip("::1") is False
    assert agent.is_ssrf_safe_ip("8.8.8.8") is True


def test_ssrf_url_and_redirect_blocking():
    with pytest.raises(ValueError):
        agent._validate_ssrf_url("http://127.0.0.1:8080/secret")
    with pytest.raises(ValueError):
        agent._validate_ssrf_url("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(ValueError):
        agent._validate_ssrf_url("file:///etc/passwd")

    handler = agent._SSRFValidatingRedirectHandler()
    req = urllib.request.Request("https://example.com/asset.jpg")
    with pytest.raises(ValueError):
        handler.redirect_request(req, None, 302, "Found", {}, "http://127.0.0.1/internal")


def test_box9_and_box1_rejected_and_missing_secret_fails_closed(monkeypatch):
    monkeypatch.setattr(agent, "WORKER_ID", "instabox-box9")
    monkeypatch.setattr(agent, "INSTABOX_WORKER_SECRET", "valid_secret_value_123456")
    with pytest.raises(SystemExit):
        agent.validate_environment_or_die()

    monkeypatch.setattr(agent, "WORKER_ID", "instabox-box1")
    with pytest.raises(SystemExit):
        agent.validate_environment_or_die()

    monkeypatch.setattr(agent, "WORKER_ID", "instabox-box2")
    monkeypatch.setattr(agent, "INSTABOX_WORKER_SECRET", "changeme_in_production")
    with pytest.raises(SystemExit):
        agent.validate_environment_or_die()


def test_hard_timeout_and_killpg_wired_in_execute_render_job():
    src = AGENT_PATH.read_text(encoding="utf-8")
    assert "start_new_session" in src
    assert "os.killpg" in src
    assert "MAX_RENDER_SECONDS" in src
    assert "lease_renewer.revoked_event.is_set()" in src


def test_render_intent_with_nested_scene_intent_serializes_to_json(tmp_path):
    import dataclasses
    import json
    from factoryos_render.contracts.render_intent import RenderIntent

    manifest = {
        "backend": "html_chromium",
        "template_id": "quiz.universal.cinematic.v2",
        "localRenderIntent": {
            "project_id": "proj_serialize_test",
            "title": "Serialize Test",
            "output_path": str(tmp_path / "out.mp4"),
            "scenes": [
                {
                    "scene_id": "scene_01",
                    "template_id": "quiz.universal.cinematic.v2",
                    "narration_text": "Test question",
                    "duration_seconds": 1.0,
                    "shots": [
                        {
                            "id": "shot_01",
                            "recipe_id": "QUIZ_QUESTION",
                            "start_seconds": 0.0,
                            "duration_seconds": 1.0,
                            "props": {"headline": "Test"},
                        }
                    ],
                }
            ],
        },
    }
    intent = agent.resolve_render_intent(manifest, tmp_path / "out.mp4", tmp_path)
    payload = (
        intent.to_dict()
        if hasattr(intent, "to_dict")
        else (dataclasses.asdict(intent) if dataclasses.is_dataclass(intent) else vars(intent))
    )
    dumped = json.dumps(payload, default=str)
    reloaded = RenderIntent.from_dict(json.loads(dumped))
    assert len(reloaded.scenes) == 1
    assert reloaded.scenes[0].scene_id == "scene_01"
    assert "cache_dir=" not in AGENT_PATH.read_text(encoding="utf-8")
