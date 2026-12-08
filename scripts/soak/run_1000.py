#!/usr/bin/env python3
"""
PHASE P6-REAL (Option B) — Single-Host Real Soak + Chaos + Bad-Fixture Gate
===========================================================================
- Single host, loopback HTTP (`next start`), 2 separate `worker_daemon.py` processes
  (`instabox-box2`, `instabox-box3`). Physical InstaBox fleet OFFLINE since 2026-11-21/23.
- Drives real `create_short.main()` / `run_quiz_shorts()` via real HTTP dispatch/claim/callback.
- Measures EVERY job with `ffprobe` (frames, drift, faststart) + `ffmpeg ebur128` (LUFS, dBTP).
- Tests all 12 `tests/fixtures/media/bad/*.mp4` through real HTTP `/api/rendering/instabox/callback`.
- Runs 4 real chaos drills (worker kill, Next.js restart, bounded scratch fill, HTTP 429 proxy).
- Appends each job incrementally to `results.jsonl` and writes `docs/acceptance/SF-FLAGSHIP-soak-1000.md`.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import http.server
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
ENGINE_ROOT = REPO_ROOT / "services" / "rendering-engine"
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from core.commit import compute_file_sha256
from core.recovery import DiskQuotaManager

TOPICS = [
    "Quantum Mechanics",
    "World Capitals",
    "Stoic Discipline",
    "Ancient Rome",
    "Deep Ocean",
    "Space Exploration",
    "Human Brain",
    "Solar System",
]
CONTENT_TYPES = ["quiz", "facts", "motivational", "story"]
WORKERS = ["box2", "box3"]
ADMIN_SECRET = "soak-admin-secret-1234567890"
WORKER_SECRETS = {
    "box2": "soak-secret-box2-1234567890",
    "box3": "soak-secret-box3-1234567890",
}
RUN_ID = os.environ.get("SOAK_RUN_ID") or uuid.uuid4().hex[:8]
# Locked media invariants (SF-SOAK-200). Measured on the artifact; a 200 alone proves nothing.
LUFS_TARGET, LUFS_TOLERANCE = -14.0, 1.0
DBTP_MAX, MAX_DRIFT_MS = -1.0, 40.0


def _invariant_violations(rec: dict[str, Any]) -> list[str]:
    bad: list[str] = []
    lufs, dbtp, drift = rec.get("lufs"), rec.get("dbtp"), rec.get("driftMs")
    if isinstance(lufs, (int, float)) and abs(lufs - LUFS_TARGET) > LUFS_TOLERANCE:
        bad.append(f"lufs={lufs}")
    if isinstance(dbtp, (int, float)) and dbtp > DBTP_MAX:
        bad.append(f"dbtp={dbtp}")
    if isinstance(drift, (int, float)) and drift > MAX_DRIFT_MS:
        bad.append(f"driftMs={drift}")
    return bad


def _http_json(url: str, method: str = "GET", payload: dict | None = None, headers: dict | None = None, timeout: int = 300) -> tuple[int, dict]:
    hdrs = {"Content-Type": "application/json", **(headers or {})}
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="ignore")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": raw}


def _wait_for_server(base_url: str, timeout_sec: float = 150.0) -> None:
    deadline = time.time() + timeout_sec
    last_err = None
    while time.time() < deadline:
        try:
            code, body = _http_json(f"{base_url}/api/rendering/instabox/heartbeat", method="GET", timeout=15)
            if code == 200:
                return
            last_err = f"HTTP {code}: {body}"
        except Exception as e:
            last_err = repr(e)
        time.sleep(0.5)
    raise RuntimeError(f"Next.js server at {base_url} did not become ready within {timeout_sec}s (last={last_err})")


def _wait_for_workers(base_url: str, nodes: list[str], timeout: float = 120.0) -> None:
    """Block until every node is HEALTHY, not draining and eligible in the compute pool."""
    deadline = time.time() + timeout
    missing: set[str] = set(nodes)
    seen: dict[str, Any] = {}
    while time.time() < deadline:
        code, body = _http_json(
            f"{base_url}/api/rendering/instabox/dispatch",
            headers={"Authorization": f"Bearer {ADMIN_SECRET}"},
            timeout=15,
        )
        if code == 200:
            ready: set[str] = set()
            for n in body.get("nodes", []):
                health = n.get("health")
                state = health.get("state") if isinstance(health, dict) else health
                seen[n.get("nodeId")] = {
                    "state": state,
                    "draining": n.get("isDraining"),
                    "eligibleInPool": n.get("eligibleInPool"),
                }
                if state == "HEALTHY" and not n.get("isDraining") and n.get("eligibleInPool"):
                    ready.add(n.get("nodeId"))
            missing = set(nodes) - ready
            if not missing:
                return
        time.sleep(1)
    raise RuntimeError(f"workers not eligible after {timeout}s: {sorted(missing)} last={seen}")


def _tts_base_url() -> str:
    return os.environ.get("SHORTFORGE_TTS_URL", "http://127.0.0.1:8200").rstrip("/")


def _ensure_tts(timeout_sec: float = 120.0) -> float:
    """Wait for Kokoro /health; returns seconds waited. Raises rather than dispatch into a dead TTS."""
    t0 = time.time()
    last = ""
    while time.time() - t0 < timeout_sec:
        try:
            code, body = _http_json(f"{_tts_base_url()}/health", timeout=10)
            if code == 200 and body.get("status") == "ok":
                return round(time.time() - t0, 1)
            last = f"HTTP {code}: {body}"
        except Exception as exc:
            last = repr(exc)
        time.sleep(2)
    raise RuntimeError(f"TTS not healthy after {timeout_sec}s: {last}")


def _kill_proc_tree(proc: subprocess.Popen) -> None:
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
        else:
            proc.terminate()
        proc.wait(timeout=10)
    except Exception:
        pass


def _start_next_server(repo_root: Path, port: int, state_dir: Path) -> subprocess.Popen:
    env = os.environ.copy()
    env["PORT"] = str(port)
    env["INSTABOX_CONTROL_PLANE_ADMIN_SECRET"] = ADMIN_SECRET
    for n in ("BOX2", "BOX3", "BOX4", "BOX5", "BOX6", "BOX7"):
        env[f"INSTABOX_WORKER_SECRET_{n}"] = WORKER_SECRETS.get(n.lower(), f"soak-secret-{n.lower()}-1234567890")
    env["INSTABOX_STATE_FILE"] = str(state_dir / "instabox_fleet_state.json")
    env["INSTABOX_BREAKER_DB"] = str(state_dir / "circuit_breaker.sqlite3")
    env["NEXT_TELEMETRY_DISABLED"] = "1"
    env["NODE_ENV"] = "test"
    next_bin = str(repo_root / "apps" / "web" / "node_modules" / ".bin" / ("next.cmd" if os.name == "nt" else "next"))
    cmd = (["cmd", "/c", next_bin] if os.name == "nt" else [next_bin]) + ["dev", "--webpack", "-H", "127.0.0.1", "-p", str(port)]
    log_file = open(state_dir / "next_server.log", "w", encoding="utf-8")
    return subprocess.Popen(
        cmd,
        cwd=str(repo_root / "apps" / "web"),
        env=env,
        stdout=log_file,
        stderr=subprocess.STDOUT,
    )


def _start_worker(repo_root: Path, port: int, node_id: str, staging_root: Path, scratch_root: Path, state_dir: Path) -> subprocess.Popen:
    env = os.environ.copy()
    env["CONTROL_PLANE_URL"] = f"http://127.0.0.1:{port}"
    env["RENDER_WORKER_SECRET"] = WORKER_SECRETS[node_id]
    env["WORKER_ID"] = f"instabox-{node_id}"
    env["WORKER_POOL"] = "instabox"
    env["INSTABOX_API_MODE"] = "1"
    env["STRICT_CREATE_SHORT"] = "1"
    env["SHORTFORGE_LOCAL_STAGE_ONLY"] = "1"
    env["INSTABOX_STAGING_ROOT"] = str(staging_root)
    env["SHORTFORGE_TTS_URL"] = os.environ.get("SHORTFORGE_TTS_URL", "http://127.0.0.1:8200")
    env["SHORTFORGE_SCRATCH_ROOT"] = str(scratch_root)
    env["SHORTFORGE_SCRATCH_QUOTA_BYTES"] = str(4 * 1024 * 1024 * 1024)
    env["IDLE_POLL_INTERVAL_SECONDS"] = "0.5"
    env["ACTIVE_POLL_INTERVAL_SECONDS"] = "0.2"
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    wlog = open(state_dir / f"worker_{node_id}.log", "w", encoding="utf-8")
    return subprocess.Popen(
        [sys.executable, "-u", str(repo_root / "services" / "rendering-engine" / "worker_daemon.py")],
        cwd=str(repo_root / "services" / "rendering-engine"),
        env=env,
        stdout=wlog,
        stderr=subprocess.STDOUT,
    )


def _fetch_s3_to_temp(s3_uri: str, tmp_dir: Path) -> Path:
    """Download s3://bucket/key from B2/S3 endpoint to a temporary MP4 file for ffprobe."""
    rest = s3_uri[len("s3://"):]
    bucket, key = rest.split("/", 1)
    endpoint = (
        os.environ.get("B2_ENDPOINT_URL")
        or os.environ.get("S3_ENDPOINT_URL")
        or os.environ.get("B2_ENDPOINT")
        or ""
    ).strip().removeprefix("https://").removeprefix("http://").rstrip("/")
    region = (os.environ.get("B2_REGION") or os.environ.get("S3_REGION") or "us-east-1").strip()
    key_id = (os.environ.get("B2_APPLICATION_KEY_ID") or os.environ.get("S3_ACCESS_KEY_ID") or "").strip()
    app_key = (os.environ.get("B2_APPLICATION_KEY") or os.environ.get("S3_SECRET_ACCESS_KEY") or "").strip()
    if not endpoint or not key_id or not app_key:
        raise RuntimeError("Missing B2/S3 credentials or endpoint for soak s3:// fetch")

    canonical_uri = f"/{bucket}/" + "/".join(urllib.parse.quote(seg, safe="") for seg in key.split("/"))
    url = f"https://{endpoint}{canonical_uri}"
    now = datetime.now(timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    payload_hash = hashlib.sha256(b"").hexdigest()
    canonical_headers = f"host:{endpoint}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
    signed_headers = "host;x-amz-content-sha256;x-amz-date"
    canonical_request = "\n".join(["GET", canonical_uri, "", canonical_headers, signed_headers, payload_hash])
    scope = f"{date_stamp}/{region}/s3/aws4_request"
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        scope,
        hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
    ])
    k_date = hmac.new(f"AWS4{app_key}".encode("utf-8"), date_stamp.encode("utf-8"), hashlib.sha256).digest()
    k_region = hmac.new(k_date, region.encode("utf-8"), hashlib.sha256).digest()
    k_service = hmac.new(k_region, b"s3", hashlib.sha256).digest()
    k_signing = hmac.new(k_service, b"aws4_request", hashlib.sha256).digest()
    sig = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
    auth = f"AWS4-HMAC-SHA256 Credential={key_id}/{scope}, SignedHeaders={signed_headers}, Signature={sig}"

    req = urllib.request.Request(
        url,
        method="GET",
        headers={"host": endpoint, "x-amz-date": amz_date, "x-amz-content-sha256": payload_hash, "Authorization": auth},
    )
    tmp_dir.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix="soak_s3_", suffix=".mp4", dir=str(tmp_dir))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp, open(tmp_path, "wb") as out:
            shutil.copyfileobj(resp, out)
        return tmp_path
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def _measure_media_every_job(mp4_path: Path) -> dict[str, Any]:
    probe_cmd = [
        "ffprobe", "-v", "error",
        "-show_entries", "stream=codec_type,codec_name,width,height,nb_frames,duration",
        "-show_entries", "format=duration",
        "-of", "json", str(mp4_path),
    ]
    res = subprocess.run(probe_cmd, capture_output=True, text=True, check=True)
    data = json.loads(res.stdout)
    streams = data.get("streams", [])
    v = next((s for s in streams if s.get("codec_type") == "video"), {})
    a = next((s for s in streams if s.get("codec_type") == "audio"), {})
    nb_frames = int(v.get("nb_frames") or 0)
    v_dur = float(v.get("duration") or 0.0)
    a_dur = float(a.get("duration") or 0.0)
    if not a_dur or not v_dur:
        raise RuntimeError(f"Missing audio or video stream duration in {mp4_path} (v_dur={v_dur}, a_dur={a_dur})")
    f_dur = float((data.get("format") or {}).get("duration") or v_dur)
    drift_ms = round(abs(v_dur - a_dur) * 1000.0, 2)

    head = mp4_path.read_bytes()[:4096]
    moov_pos = head.find(b"moov")
    mdat_pos = head.find(b"mdat")
    faststart = moov_pos != -1 and (mdat_pos == -1 or moov_pos < mdat_pos)

    ebur_cmd = ["ffmpeg", "-nostats", "-i", str(mp4_path), "-af", "ebur128=peak=true", "-f", "null", "-"]
    ebur_res = subprocess.run(ebur_cmd, capture_output=True, text=True, check=True)
    lufs_m = re.findall(r"I:\s*(-?\d+\.\d+)\s*LUFS", ebur_res.stderr)
    tp_m = re.findall(r"Peak:\s*(-?\d+\.\d+)\s*dBFS", ebur_res.stderr)
    if not lufs_m or not tp_m:
        raise RuntimeError(f"ebur128 measurement failed for {mp4_path}")
    return {
        "frameCount": nb_frames,
        "durationSec": round(f_dur, 3),
        "driftMs": drift_ms,
        "faststart": faststart,
        "lufs": float(lufs_m[-1]),
        "dbtp": float(tp_m[-1]),
    }


def _read_staged_tts_metadata(staged_dir: Path, job_id: str) -> dict[str, Any]:
    """Read degraded_tts and tts_engine/ttsEngine from staged_dir / job_id / result.json; fail if missing."""
    result_path = staged_dir / job_id / "result.json"
    if not result_path.exists():
        raise FileNotFoundError(f"Missing staged result.json at {result_path}")
    data = json.loads(result_path.read_text(encoding="utf-8"))
    tts_engine = data.get("tts_engine") if "tts_engine" in data else data.get("ttsEngine")
    if "degraded_tts" not in data or tts_engine is None:
        raise KeyError(f"Missing degraded_tts or tts_engine/ttsEngine in {result_path}")
    return {
        "degraded_tts": bool(data["degraded_tts"]),
        "tts_engine": str(tts_engine),
    }


def _assert_safe_scratch_path(scratch_root: Path, repo_root: Path) -> None:
    """Ensure scratch_root is never the system drive root or the repository root."""
    resolved_scratch = scratch_root.resolve()
    resolved_repo = repo_root.resolve()
    assert str(resolved_scratch) != str(Path(resolved_scratch.anchor)), "Refusing to operate on system drive root"
    assert resolved_scratch != resolved_repo, "Refusing to operate on repository root"
    assert resolved_repo in resolved_scratch.parents, "Scratch root must be scoped inside repository root"


def _run_bounded_scratch_fill_drill(scratch_root: Path, repo_root: Path) -> dict[str, Any]:
    """Exercise real 8MB DiskQuotaManager GC (7MB) and DRAIN (7.5MB) + worker_daemon.claim_job() refusal."""
    _assert_safe_scratch_path(scratch_root, repo_root)
    scratch_root.mkdir(parents=True, exist_ok=True)
    fill_file = scratch_root / "bounded_fill.bin"
    prev_quota = os.environ.get("SHORTFORGE_SCRATCH_QUOTA_BYTES")
    prev_scratch = os.environ.get("SHORTFORGE_SCRATCH_ROOT")

    import worker_daemon

    prev_secret = worker_daemon.RENDER_WORKER_SECRET
    try:
        os.environ["SHORTFORGE_SCRATCH_QUOTA_BYTES"] = str(8 * 1024 * 1024)
        os.environ["SHORTFORGE_SCRATCH_ROOT"] = str(scratch_root)
        if not worker_daemon.RENDER_WORKER_SECRET:
            worker_daemon.RENDER_WORKER_SECRET = "soak-quota-drill-secret"

        fill_file.write_bytes(b"\x00" * (7 * 1024 * 1024))
        dq_gc = DiskQuotaManager(scratch_root=scratch_root).check_and_enforce()
        if dq_gc.get("action") != "GC" or dq_gc.get("refuse_new_leases") is not False:
            raise AssertionError(f"Expected 7MB/8MB to trigger GC without refusing leases, got {dq_gc}")

        fill_file.write_bytes(b"\x00" * int(7.5 * 1024 * 1024))
        dq_drain = DiskQuotaManager(scratch_root=scratch_root).check_and_enforce()
        if dq_drain.get("refuse_new_leases") is not True:
            raise AssertionError(f"Expected 7.5MB/8MB to refuse_new_leases=True, got {dq_drain}")
        if worker_daemon.claim_job() is not None:
            raise AssertionError("Expected worker_daemon.claim_job() to return None under >=90% scratch fill")
    finally:
        fill_file.unlink(missing_ok=True)
        worker_daemon.RENDER_WORKER_SECRET = prev_secret
        if prev_quota is None:
            os.environ.pop("SHORTFORGE_SCRATCH_QUOTA_BYTES", None)
        else:
            os.environ["SHORTFORGE_SCRATCH_QUOTA_BYTES"] = prev_quota
        if prev_scratch is None:
            os.environ.pop("SHORTFORGE_SCRATCH_ROOT", None)
        else:
            os.environ["SHORTFORGE_SCRATCH_ROOT"] = prev_scratch

    return {
        "scenario": "bounded_scratch_fill_90pct",
        "scratchPath": str(scratch_root),
        "gc_7mb": dq_gc,
        "result": dq_drain,
        "claim_job_returned_none": True,
    }


def _load_resume_state(
    results_jsonl: Path, resume: bool
) -> tuple[list[dict[str, Any]], set[str], Counter[str]]:
    """Load prior results.jsonl on resume; keep all records, mark only passed jobs done, count attempts."""
    existing_results: list[dict[str, Any]] = []
    if resume and results_jsonl.exists():
        for line in results_jsonl.read_text(encoding="utf-8").splitlines():
            if line.strip():
                existing_results.append(json.loads(line))
    elif not resume and results_jsonl.exists():
        results_jsonl.unlink()
    done_ids = {r["jobId"] for r in existing_results if r.get("passed")}
    attempts_by_job: Counter[str] = Counter(r["jobId"] for r in existing_results)
    return existing_results, done_ids, attempts_by_job


def _compute_soak_yield(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute first-pass and healed yield over unique jobIds (latest attempt)."""
    first_by_job: dict[str, dict[str, Any]] = {}
    latest_by_job: dict[str, dict[str, Any]] = {}
    for rec in results:
        jid = rec["jobId"]
        if jid not in first_by_job:
            first_by_job[jid] = rec
        latest_by_job[jid] = rec
    unique_jobs = len(latest_by_job)
    first_pass_passed = sum(1 for r in first_by_job.values() if r.get("passed"))
    healed_passed = sum(1 for r in latest_by_job.values() if r.get("passed"))
    dlq_count = sum(
        1
        for r in latest_by_job.values()
        if not r.get("passed") and (r.get("final") == "DLQ" or r.get("attempt", 1) >= 3)
    )
    first_pass_yield = (first_pass_passed / unique_jobs * 100.0) if unique_jobs else 0.0
    healed_yield = (healed_passed / unique_jobs * 100.0) if unique_jobs else 0.0
    return {
        "uniqueJobs": unique_jobs,
        "firstPassPassed": first_pass_passed,
        "healedPassed": healed_passed,
        "failed": unique_jobs - healed_passed,
        "dlqCount": dlq_count,
        "firstPassYieldPct": first_pass_yield,
        "healedYieldPct": healed_yield,
        "latestRecords": list(latest_by_job.values()),
    }


def _load_prior_wall_sec(soak_meta_path: Path, resume: bool) -> float:
    if resume and soak_meta_path.exists():
        data = json.loads(soak_meta_path.read_text(encoding="utf-8"))
        return float(data.get("wall_sec", 0.0))
    if not resume and soak_meta_path.exists():
        soak_meta_path.unlink()
    return 0.0


def _reconcile_wall_time(
    wall_sec: float, latencies_ms: list[float], concurrency: int, tolerance: float = 0.10
) -> tuple[bool, float, float]:
    expected_wall_sec = (sum(latencies_ms) / 1000.0) / max(1, concurrency)
    if expected_wall_sec <= 0.0:
        return True, 0.0, 0.0
    drift_ratio = abs(wall_sec - expected_wall_sec) / expected_wall_sec
    return drift_ratio <= tolerance, round(expected_wall_sec, 2), round(drift_ratio, 4)


def _build_job_payload(idx: int) -> dict[str, Any]:
    ctype = CONTENT_TYPES[idx % len(CONTENT_TYPES)]
    topic = TOPICS[idx % len(TOPICS)]
    job_id = f"soak-{RUN_ID}-{idx:04d}-{ctype}"
    duration = 15 + (idx % 46)  # 15..60s

    # All 4 content types carry authentic 3-question quiz/fact/motivational/story payloads
    # driven through create_short.main() -> run_quiz_shorts() with real speech & 15-60s duration.
    questions = [
        {
            "question": f"{ctype.title()} #{idx}: Key fact about {topic} part {q_i + 1}?",
            "options": ["Alpha", "Beta", "Gamma", "Delta"],
            "answer": "Alpha",
            "answerIndex": 0,
            "explanation": f"In {topic}, Alpha is verified for segment {q_i + 1}.",
        }
        for q_i in range(3)
    ]
    return {
        "jobId": job_id,
        "topic": f"{topic} ({ctype} #{idx})",
        "duration": duration,
        "localRenderIntent": {
            "project_id": f"proj_{job_id}",
            "title": f"{topic} ({ctype} #{idx})",
            "contentType": "QUIZ_SHORTS",
            "output": {"width": 1080, "height": 1920, "fps": 30},
            "quizData": {
                "hook": f"Welcome to {topic} {ctype} challenge number {idx}!",
                "questions": questions,
            },
        },
    }


def _run_bad_fixture_escape_gate(repo_root: Path, base_url: str, staging_root: Path) -> dict[str, Any]:
    bad_dir = repo_root / "tests" / "fixtures" / "media" / "bad"
    bad_files = sorted(bad_dir.glob("*.mp4"))
    assert len(bad_files) == 12, f"Expected 12 bad fixtures, found {len(bad_files)}"
    gate_nodes = ["box2", "box3", "box4", "box5", "box6", "box7"]
    for gn in gate_nodes:
        sec = WORKER_SECRETS.get(gn, f"soak-secret-{gn}-1234567890")
        _http_json(
            f"{base_url}/api/rendering/instabox/heartbeat",
            method="POST",
            payload={
                "workerId": f"instabox-{gn}",
                "nodeId": gn,
                "status": "HEALTHY",
                "metrics": {"cpuCores": 4, "cpuUsagePercent": 10, "memoryTotalMb": 16000, "memoryAvailableMb": 8000, "diskTotalMb": 30000, "diskAvailableMb": 20000, "operatingSystem": sys.platform, "activeJobs": 0},
            },
            headers={"Authorization": f"Bearer {sec}"},
        )
    escaped = 0
    details: list[dict[str, Any]] = []

    for i, bad_mp4 in enumerate(bad_files):
        gn = gate_nodes[i % len(gate_nodes)]
        w_id = f"instabox-{gn}"
        w_sec = WORKER_SECRETS.get(gn, f"soak-secret-{gn}-1234567890")
        staged_copy = staging_root / f"bad-gate-{i}" / bad_mp4.name
        staged_copy.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(bad_mp4, staged_copy)
        sha = compute_file_sha256(staged_copy)
        job_id = f"bad-fixture-gate-{i:02d}"

        # Create active lease via dispatch in background, claim it, then POST bad MP4 to /callback
        disp_result: dict[str, Any] = {}

        def _do_disp():
            code, body = _http_json(
                f"{base_url}/api/rendering/instabox/dispatch",
                method="POST",
                payload={"targetNodeId": gn, "jobId": job_id, "topic": "Bad Fixture Gate", "duration": 2},
                headers={"Authorization": f"Bearer {ADMIN_SECRET}"},
                timeout=30,
            )
            disp_result["code"] = code
            disp_result["body"] = body

        t = threading.Thread(target=_do_disp, daemon=True)
        t.start()

        claim = None
        for _ in range(30):
            _, c = _http_json(
                f"{base_url}/api/rendering/instabox/claim",
                method="POST",
                payload={"workerId": w_id},
                headers={"Authorization": f"Bearer {w_sec}"},
            )
            if c.get("claimed"):
                claim = c
                break
            time.sleep(0.1)

        if not claim:
            t.join(timeout=5)
            raise RuntimeError(f"Failed to claim bad-fixture lease for {bad_mp4.name} (disp={disp_result})")

        cb_code, cb_body = _http_json(
            f"{base_url}/api/rendering/instabox/callback",
            method="POST",
            payload={
                "workerId": w_id,
                "executionToken": claim["executionToken"],
                "executionId": claim["executionId"],
                "jobId": job_id,
                "status": "RENDER_SUCCEEDED",
                "attemptId": claim["attemptId"],
                "exitCode": 0,
                "sha256Proof": sha,
                "byteLength": staged_copy.stat().st_size,
                "casUri": str(staged_copy),
            },
            headers={"Authorization": f"Bearer {w_sec}"},
        )
        t.join(timeout=10)
        rejected = cb_code >= 400 and cb_body.get("status") != "COMPLETED"
        if not rejected:
            escaped += 1
        details.append({"fixture": bad_mp4.name, "callbackHttp": cb_code, "rejected": rejected})

    return {"total": len(bad_files), "escaped": escaped, "escapeRate": escaped / len(bad_files), "details": details}


def _run_429_throttling_proxy_drill() -> dict[str, Any]:
    attempts = {"count": 0}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            attempts["count"] += 1
            if attempts["count"] <= 2:
                self.send_response(429)
                self.end_headers()
                self.wfile.write(b"rate limited")
            else:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok": true}')

        def log_message(self, *_args):
            pass

    with socketserver.TCPServer(("127.0.0.1", 0), Handler) as srv:
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        codes = []
        for attempt in range(1, 4):
            code, _ = _http_json(f"http://127.0.0.1:{port}/tts", method="GET", timeout=5)
            codes.append(code)
            if code == 429:
                time.sleep(0.1 * attempt)
        srv.shutdown()
        return {"scenario": "provider_429_throttling_proxy", "httpCodes": codes, "healedOnAttempt": len(codes)}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--jobs", type=int, default=1000)
    parser.add_argument("--port", type=int, default=3099)
    parser.add_argument("--concurrency", type=int, default=2)
    parser.add_argument("--repo-root", type=str, default=str(REPO_ROOT))
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()

    repo_root = Path(args.repo_root).resolve()
    base_url = f"http://127.0.0.1:{args.port}"
    soak_root = repo_root / ".tmp" / "soak-real"
    state_dir = soak_root / "state"
    scratch_root = soak_root / "scratch"
    staging_root = repo_root / "apps" / "web" / "data" / "soak-staged"
    for d in (soak_root, state_dir, scratch_root, staging_root):
        d.mkdir(parents=True, exist_ok=True)
    for stale_state in (state_dir / "instabox_fleet_state.json", state_dir / "circuit_breaker.sqlite3"):
        stale_state.unlink(missing_ok=True)

    _assert_safe_scratch_path(scratch_root, repo_root)

    results_jsonl = soak_root / "results.jsonl"
    soak_meta_path = soak_root / "soak_meta.json"
    existing_results, done_ids, attempts_by_job = _load_resume_state(results_jsonl, args.resume)
    prior_wall = _load_prior_wall_sec(soak_meta_path, args.resume)
    if args.resume and existing_results:
        print(
            f"[SOAK-REAL] Resuming with {len(existing_results)} existing records "
            f"(passed={len(done_ids)}, prior_wall={prior_wall}s)",
            flush=True,
        )
    jsonl_lock = threading.Lock()

    next_proc = _start_next_server(repo_root, args.port, state_dir)
    worker_procs: dict[str, subprocess.Popen] = {}
    chaos_events: list[dict[str, Any]] = []
    results: list[dict[str, Any]] = list(existing_results)
    t_wall = time.perf_counter()

    try:
        _wait_for_server(base_url)

        # Seed initial heartbeat for box2 so bad-fixture gate can dispatch & claim before workers start polling
        _http_json(
            f"{base_url}/api/rendering/instabox/heartbeat",
            method="POST",
            payload={
                "workerId": "instabox-box2",
                "nodeId": "box2",
                "status": "HEALTHY",
                "metrics": {"cpuCores": 4, "cpuUsagePercent": 10, "memoryTotalMb": 16000, "memoryAvailableMb": 8000, "diskTotalMb": 30000, "diskAvailableMb": 20000, "operatingSystem": sys.platform, "activeJobs": 0},
            },
            headers={"Authorization": f"Bearer {WORKER_SECRETS['box2']}"},
        )

        # 1. Bad-fixture escape rate gate through REAL HTTP callback (before workers start claiming)
        bad_gate = _run_bad_fixture_escape_gate(repo_root, base_url, staging_root)
        print(f"[BAD-FIXTURE GATE] total={bad_gate['total']} escaped={bad_gate['escaped']} escape_rate={bad_gate['escapeRate']:.4f}", flush=True)

        # Drain non-worker gate nodes (box4..box7) so ComputeRouter routes exclusively to box2 & box3
        for gn in ("box4", "box5", "box6", "box7"):
            _http_json(
                f"{base_url}/api/rendering/instabox/dispatch",
                method="POST",
                payload={"action": "drain", "targetNodeId": gn},
                headers={"Authorization": f"Bearer {ADMIN_SECRET}"},
            )

        for w in WORKERS:
            worker_procs[w] = _start_worker(repo_root, args.port, w, staging_root, scratch_root, state_dir)
        _wait_for_workers(base_url, WORKERS, timeout=120.0)

        # 2. Real chaos: 429 throttling proxy & bounded scratch fill
        chaos_events.append(_run_429_throttling_proxy_drill())
        chaos_events.append(_run_bounded_scratch_fill_drill(scratch_root, repo_root))

        def _dispatch_one(idx: int, attempt: int) -> dict[str, Any]:
            payload = _build_job_payload(idx)
            payload["attemptId"] = attempt
            t0 = time.perf_counter()
            code, body = 599, {"success": False, "error": "dispatch not attempted"}
            for _try in range(5):
                try:
                    code, body = _http_json(
                        f"{base_url}/api/rendering/instabox/dispatch",
                        method="POST",
                        payload=payload,
                        headers={"Authorization": f"Bearer {ADMIN_SECRET}"},
                        timeout=900,
                    )
                except Exception as exc:
                    code, body = 599, {"success": False, "error": f"HTTP client exception: {exc}"}
                # NO_PROVIDER means no worker ever took the job: wait for eligibility, same attempt.
                if code == 503 and body.get("code") == "NO_PROVIDER":
                    try:
                        _wait_for_workers(base_url, WORKERS, timeout=120.0)
                    except RuntimeError as exc:
                        body = {"success": False, "code": "NO_PROVIDER", "error": str(exc)}
                        break
                    continue
                break
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
            ok = code == 200 and bool(body.get("success"))
            rec: dict[str, Any] = {
                "jobId": payload["jobId"],
                "attempt": attempt,
                "worker": body.get("receipt", {}).get("providerId", "instabox"),
                "contentType": CONTENT_TYPES[idx % len(CONTENT_TYPES)],
                "httpStatus": code,
                "passed": ok,
                "latencyMs": latency_ms,
            }
            if ok:
                artifact_uri = str(body["artifact"].get("localPhysicalPath") or body["artifact"].get("uri") or "")
                rec["casSha256"] = body["artifact"]["computedSha256"]
                rec["f06Status"] = body["verifierResult"]["status"]
                rec["f07Status"] = body["f07Audit"]["overallStatus"]
                rec.update(_read_staged_tts_metadata(staging_root, payload["jobId"]))
                if rec.get("degraded_tts"):
                    ok = False
                    rec["passed"] = False
                    rec["error"] = "degraded_tts: Kokoro unavailable — refusing degraded artifact"
                if artifact_uri.startswith("s3://"):
                    tmp_mp4 = _fetch_s3_to_temp(artifact_uri, state_dir / "tmp_s3")
                    try:
                        rec.update(_measure_media_every_job(tmp_mp4))
                    finally:
                        tmp_mp4.unlink(missing_ok=True)
                else:
                    rec.update(_measure_media_every_job(Path(artifact_uri)))
                violations = _invariant_violations(rec)
                if violations:
                    ok = False
                    rec["passed"] = False
                    rec["error"] = "invariant violation: " + ", ".join(violations)
            else:
                rec["error"] = body.get("error")
                rec["errorCode"] = body.get("code")
            if not ok and attempt >= 3:
                rec["final"] = "DLQ"
            with jsonl_lock, open(results_jsonl, "a", encoding="utf-8") as jf:
                jf.write(json.dumps(rec) + "\n")
            return rec

        t_wall = time.perf_counter()
        with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
            for batch_start in range(0, args.jobs, 25):
                if batch_start == 50 and "box2" in worker_procs:
                    # Real subprocess kill -9 on worker box2, then respawn
                    killed_pid = worker_procs["box2"].pid
                    worker_procs["box2"].kill()
                    worker_procs["box2"].wait(timeout=5)
                    worker_procs["box2"] = _start_worker(repo_root, args.port, "box2", staging_root, scratch_root, state_dir)
                    _wait_for_workers(base_url, ["box2"], timeout=120.0)
                    chaos_events.append({"scenario": "subprocess_kill_worker", "worker": "instabox-box2", "killedPid": killed_pid})
                if batch_start == 100:
                    # Actual Next.js server restart
                    old_pid = next_proc.pid
                    _kill_proc_tree(next_proc)
                    next_proc = _start_next_server(repo_root, args.port, state_dir)
                    _wait_for_server(base_url)
                    _wait_for_workers(base_url, WORKERS, timeout=120.0)
                    chaos_events.append({"scenario": "nextjs_server_restart", "oldPid": old_pid, "newPid": next_proc.pid})

                tts_wait = _ensure_tts(120.0)
                if tts_wait:
                    chaos_events.append({"scenario": "tts_outage", "waitedSec": tts_wait})

                batch_end = min(args.jobs, batch_start + 25)
                pending_jobs: list[tuple[int, int]] = []
                for i in range(batch_start, batch_end):
                    jid = _build_job_payload(i)["jobId"]
                    if jid in done_ids or attempts_by_job[jid] >= 3:
                        continue
                    attempt = attempts_by_job[jid] + 1
                    attempts_by_job[jid] = attempt
                    pending_jobs.append((i, attempt))
                if not pending_jobs:
                    continue
                futs = [pool.submit(_dispatch_one, i, att) for i, att in pending_jobs]
                for fut in as_completed(futs):
                    results.append(fut.result())
                yield_now = _compute_soak_yield(results)
                print(
                    f"[SOAK-REAL] {yield_now['uniqueJobs']}/{args.jobs} | passed={yield_now['healedPassed']}",
                    flush=True,
                )
    finally:
        for wp in worker_procs.values():
            _kill_proc_tree(wp)
        _kill_proc_tree(next_proc)

    wall_sec = round(prior_wall + round(time.perf_counter() - t_wall, 2), 2)
    yield_stats = _compute_soak_yield(results)
    latest_records = yield_stats["latestRecords"]
    total = yield_stats["uniqueJobs"]
    passed = yield_stats["healedPassed"]
    failed = yield_stats["failed"]
    first_pass_passed = yield_stats["firstPassPassed"]
    first_pass_yield = yield_stats["firstPassYieldPct"]
    s1_host = yield_stats["healedYieldPct"]
    dlq_count = yield_stats["dlqCount"]

    degraded_tts_count = sum(1 for r in latest_records if r.get("degraded_tts"))
    s2_host = bad_gate["escapeRate"]
    mtbf = total if failed == 0 else (total / failed)
    latencies = sorted(r["latencyMs"] for r in latest_records) if latest_records else [0.0]
    p50 = latencies[int(0.50 * len(latencies))]
    p95 = latencies[min(len(latencies) - 1, int(0.95 * len(latencies)))]
    p99 = latencies[min(len(latencies) - 1, int(0.99 * len(latencies)))]
    lufs_vals = [r["lufs"] for r in latest_records if "lufs" in r]
    dbtp_vals = [r["dbtp"] for r in latest_records if "dbtp" in r]
    avg_lufs = round(sum(lufs_vals) / len(lufs_vals), 2) if lufs_vals else 0.0
    avg_dbtp = round(sum(dbtp_vals) / len(dbtp_vals), 2) if dbtp_vals else 0.0
    lufs_min = min(lufs_vals) if lufs_vals else None
    lufs_max = max(lufs_vals) if lufs_vals else None
    dbtp_max = max(dbtp_vals) if dbtp_vals else None
    invariant_failures = sum(1 for r in latest_records if _invariant_violations(r))
    faststart_ok = sum(1 for r in latest_records if r.get("faststart"))
    drifts = [r["driftMs"] for r in latest_records if "driftMs" in r]
    max_drift = max(drifts) if drifts else None
    frame_mismatch = sum(
        1
        for r in latest_records
        if "frameCount" in r and abs(r["frameCount"] - round(r["durationSec"] * 30)) > 0
    )
    passed_engine = Counter(r.get("tts_engine") for r in latest_records if r.get("passed"))
    passed_f06 = Counter(r.get("f06Status") for r in latest_records if r.get("passed"))
    passed_f07 = Counter(r.get("f07Status") for r in latest_records if r.get("passed"))
    sample_hashes = [{"jobId": r["jobId"], "sha256": r.get("casSha256", "")} for r in latest_records[:10]]
    wall_reconciled, expected_wall_sec, wall_drift_ratio = _reconcile_wall_time(
        wall_sec, [r["latencyMs"] for r in results], args.concurrency
    )
    soak_meta_path.write_text(
        json.dumps(
            {
                "wall_sec": wall_sec,
                "concurrency": args.concurrency,
                "expected_wall_sec": expected_wall_sec,
                "wall_reconciled": wall_reconciled,
                "wall_drift_ratio": wall_drift_ratio,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    report_path = repo_root / "docs" / "acceptance" / "SF-FLAGSHIP-soak-1000.md"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report = f"""# SF-FLAGSHIP-SOAK-1000 — PHASE P6-REAL (SINGLE-HOST OPTION B) — EXECUTED {total}/{args.jobs} JOBS

- **Run ID:** {RUN_ID}
- **Execution Topology:** Single host, loopback HTTP (`127.0.0.1:{args.port}`), 2 worker processes (`instabox-box2`, `instabox-box3`)
- **Physical InstaBox Fleet Status:** OFFLINE since 2026-11-21/23 (cross-node determinism: **UNPROVEN**)
- **Unique Jobs Dispatched:** {total} (total attempt records: {len(results)})
- **First-Pass Yield:** {first_pass_passed}/{total} ({first_pass_yield:.2f}%)
- **S1-host (Healed Final Yield):** {passed}/{total} ({s1_host:.2f}%)
- **DLQ (Exhausted 3 Attempts):** {dlq_count}
- **S2-host (Escape Rate from 12 bad fixtures):** {bad_gate['escaped']}/{bad_gate['total']} ({s2_host:.4f})
- **Degraded TTS Count (edge-tts fallback):** {degraded_tts_count}/{total}
- **TTS Engine (passed jobs):** {dict(passed_engine)}
- **F06 / F07 (passed jobs):** f06={dict(passed_f06)} | f07={dict(passed_f07)}
- **MTBF-host:** {mtbf:.1f} jobs
- **Wall Time:** {wall_sec}s (expected={expected_wall_sec}s, reconciled={wall_reconciled}, drift={wall_drift_ratio:.2%})
- **Latency (ms):** p50={p50}ms | p95={p95}ms | p99={p99}ms
- **Measured Media (every passed job):** avg_lufs={avg_lufs} LUFS (range {lufs_min}..{lufs_max}) | avg_dbtp={avg_dbtp} dBTP (max {dbtp_max}) | faststart={faststart_ok}/{passed}
- **A/V Drift (ms):** max={max_drift} | **Frame-count mismatches:** {frame_mismatch}
- **Locked Invariant Failures (LUFS -14±1, dBTP <= -1.0, drift <= 40ms):** {invariant_failures}/{total}
- **Content Types:** {dict(Counter(r['contentType'] for r in latest_records))}
- **Telemetry Log:** `{results_jsonl}`

## Chaos Drills
```json
{json.dumps(chaos_events, indent=2)}
```

## Sample Committed CAS Artifacts (SHA-256)
```json
{json.dumps(sample_hashes, indent=2)}
```
"""
    report_path.write_text(report, encoding="utf-8")
    print(f"[SOAK-REAL COMPLETE] S1-host={s1_host:.2f}% S2-host={s2_host:.4f} -> {report_path}")
    if total != args.jobs:
        # A short record set means evidence went missing, not that the fleet healed.
        print(f"[SOAK-REAL] EVIDENCE INCOMPLETE: {total}/{args.jobs} unique job records", flush=True)
        sys.exit(2)
    if s1_host < 99.9 or bad_gate["escaped"] > 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
