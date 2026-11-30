from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
SOAK_DIR = REPO_ROOT / "scripts" / "soak"
if str(SOAK_DIR) not in sys.path:
    sys.path.insert(0, str(SOAK_DIR))

import run_1000


def test_m1_measure_media_detects_300ms_av_drift_and_f07_threshold() -> None:
    bad_300ms = REPO_ROOT / "tests" / "fixtures" / "media" / "bad" / "bad_g08_av_drift_300ms.mp4"
    good_mp4 = REPO_ROOT / "tests" / "fixtures" / "media" / "good" / "doctrine_valid.mp4"

    bad_metrics = run_1000._measure_media_every_job(bad_300ms)
    assert 295.0 <= bad_metrics["driftMs"] <= 305.0
    # F07 AV sync gate threshold is 40ms (DOCTRINE_MAX_AV_DRIFT_SEC ~ 33.3ms / 40ms)
    assert bad_metrics["driftMs"] > 40.0

    good_metrics = run_1000._measure_media_every_job(good_mp4)
    assert good_metrics["driftMs"] <= 40.0


def test_m1_measure_media_fails_closed_when_audio_or_video_duration_missing(tmp_path: Path) -> None:
    dummy_mp4 = tmp_path / "dummy.mp4"
    dummy_mp4.write_bytes(b"\x00" * 64)
    probe_payload = {
        "streams": [
            {"codec_type": "video", "nb_frames": "60", "duration": "2.0"},
            {"codec_type": "audio"},
        ],
        "format": {"duration": "2.0"},
    }
    fake_proc = subprocess.CompletedProcess(args=["ffprobe"], returncode=0, stdout=json.dumps(probe_payload), stderr="")
    with (
        patch.object(run_1000.subprocess, "run", return_value=fake_proc),
        pytest.raises(RuntimeError, match="Missing audio or video stream duration"),
    ):
        run_1000._measure_media_every_job(dummy_mp4)


def test_m2_read_staged_tts_metadata_from_result_json_not_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SHORTFORGE_DEGRADED_TTS_OVERRIDE", "1")
    staged_dir = tmp_path / "staged"
    job_dir = staged_dir / "soakreal-0001-quiz"
    job_dir.mkdir(parents=True)
    (job_dir / "result.json").write_text(
        json.dumps({"jobId": "soakreal-0001-quiz", "degraded_tts": False, "ttsEngine": "kokoro"}),
        encoding="utf-8",
    )

    meta = run_1000._read_staged_tts_metadata(staged_dir, "soakreal-0001-quiz")
    assert meta == {"degraded_tts": False, "tts_engine": "kokoro"}

    with pytest.raises(FileNotFoundError):
        run_1000._read_staged_tts_metadata(staged_dir, "missing-job")

    incomplete_dir = staged_dir / "incomplete-job"
    incomplete_dir.mkdir(parents=True)
    (incomplete_dir / "result.json").write_text(json.dumps({"jobId": "incomplete-job"}), encoding="utf-8")
    with pytest.raises(KeyError):
        run_1000._read_staged_tts_metadata(staged_dir, "incomplete-job")


def test_m3_real_disk_quota_manager_8mb_gc_drain_and_claim_refusal(tmp_path: Path) -> None:
    run_1000_src = (SOAK_DIR / "run_1000.py").read_text(encoding="utf-8")
    assert "disk_usage_fn" not in run_1000_src

    fake_repo = tmp_path / "repo"
    fake_repo.mkdir()
    scratch = fake_repo / ".tmp" / "soak-real" / "scratch"

    with pytest.raises(AssertionError, match="system drive root"):
        run_1000._assert_safe_scratch_path(Path(tmp_path.anchor), fake_repo)
    with pytest.raises(AssertionError, match="repository root"):
        run_1000._assert_safe_scratch_path(fake_repo, fake_repo)

    res = run_1000._run_bounded_scratch_fill_drill(scratch, fake_repo)
    assert res["gc_7mb"]["action"] == "GC"
    assert res["gc_7mb"]["refuse_new_leases"] is False
    assert res["result"]["action"] == "DRAIN"
    assert res["result"]["refuse_new_leases"] is True
    assert res["claim_job_returned_none"] is True
    assert not (scratch / "bounded_fill.bin").exists()


def test_m4_resume_preserves_records_retries_caps_at_3_dlq_and_reports_yields(tmp_path: Path) -> None:
    results_jsonl = tmp_path / "results.jsonl"
    prior_records = [
        {"jobId": "job-1", "attempt": 1, "passed": True, "latencyMs": 1000.0},
        {"jobId": "job-2", "attempt": 1, "passed": False, "latencyMs": 1000.0},
        {"jobId": "job-3", "attempt": 1, "passed": False, "latencyMs": 1000.0},
        {"jobId": "job-3", "attempt": 2, "passed": False, "latencyMs": 1000.0},
        {"jobId": "job-3", "attempt": 3, "passed": False, "final": "DLQ", "latencyMs": 1000.0},
    ]
    results_jsonl.write_text("\n".join(json.dumps(r) for r in prior_records) + "\n", encoding="utf-8")

    existing, done_ids, attempts_by_job = run_1000._load_resume_state(results_jsonl, resume=True)
    assert len(existing) == 5
    assert done_ids == {"job-1"}
    assert attempts_by_job == {"job-1": 1, "job-2": 1, "job-3": 3}

    # job-1 is done, job-3 is capped at 3 attempts, job-2 retries at attempt 2
    to_run = [
        jid for jid in ("job-1", "job-2", "job-3")
        if jid not in done_ids and attempts_by_job[jid] < 3
    ]
    assert to_run == ["job-2"]
    retry_rec = {"jobId": "job-2", "attempt": attempts_by_job["job-2"] + 1, "passed": True, "latencyMs": 1000.0}
    assert retry_rec["attempt"] == 2

    all_records = [*existing, retry_rec]
    y = run_1000._compute_soak_yield(all_records)
    assert y["uniqueJobs"] == 3
    assert y["firstPassPassed"] == 1
    assert y["healedPassed"] == 2
    assert y["dlqCount"] == 1
    assert y["firstPassYieldPct"] == pytest.approx(33.333, abs=0.1)
    assert y["healedYieldPct"] == pytest.approx(66.667, abs=0.1)


def test_m5_cumulative_wall_sec_persistence_and_reconciliation(tmp_path: Path) -> None:
    soak_meta = tmp_path / "soak_meta.json"
    soak_meta.write_text(json.dumps({"wall_sec": 12.5}), encoding="utf-8")

    prior_wall = run_1000._load_prior_wall_sec(soak_meta, resume=True)
    assert prior_wall == 12.5

    wall_sec = round(prior_wall + round(7.5, 2), 2)
    assert wall_sec == 20.0

    ok, expected, drift = run_1000._reconcile_wall_time(wall_sec, [10000.0, 10000.0, 10000.0, 10000.0], concurrency=2)
    assert ok is True
    assert expected == 20.0
    assert drift == 0.0

    bad_ok, _, bad_drift = run_1000._reconcile_wall_time(30.0, [10000.0, 10000.0, 10000.0, 10000.0], concurrency=2)
    assert bad_ok is False
    assert bad_drift == 0.5
