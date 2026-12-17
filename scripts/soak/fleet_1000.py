#!/usr/bin/env python3
import json, os, re, subprocess, sys, threading, time, urllib.error, urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

env = dict(l.split("=", 1) for l in open("/data/workspace/ShortForge/apps/web/.env.local") if "=" in l and not l.startswith("#"))
ADMIN = env["INSTABOX_CONTROL_PLANE_ADMIN_SECRET"].strip()
BASE = "http://127.0.0.1:3000"
RUN_ID = os.environ.get("SOAK_RUN_ID", "f1000a")
TOTAL_JOBS = int(os.environ.get("FLEET_JOBS", "1000"))
CONCURRENCY = int(os.environ.get("FLEET_CONCURRENCY", "9"))
MAX_JOB_ATTEMPTS = 3

TOPICS = [
    "Quantum Mechanics", "World Capitals", "Stoic Discipline", "Ancient Rome",
    "Deep Ocean", "Space Exploration", "Human Brain", "Solar System",
]
CONTENT_TYPES = ["quiz", "facts", "motivational", "story"]
WORKERS = ["box3", "box5", "box6", "box7", "box8", "box10", "box11", "box12", "box13"]

RESULTS_PATH = Path("/tmp/fleet-1000/results.jsonl")
SUMMARY_PATH = Path("/tmp/fleet-1000/summary.json")
LOCK = threading.Lock()

def http_json(url, method="GET", payload=None, timeout=600):
    hdrs = {"Content-Type": "application/json", "Authorization": f"Bearer {ADMIN}"}
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="ignore")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": raw}

def measure_media(mp4_path: str) -> dict:
    p = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "json", mp4_path],
        capture_output=True, text=True, check=True,
    )
    streams = json.loads(p.stdout).get("streams", [])
    v_dur = float(next(s["duration"] for s in streams if s["codec_type"] == "video"))
    a_dur = float(next(s["duration"] for s in streams if s["codec_type"] == "audio"))
    drift_ms = round(abs(v_dur - a_dur) * 1000.0, 2)
    eb = subprocess.run(
        ["ffmpeg", "-nostats", "-i", mp4_path, "-af", "ebur128=peak=true", "-f", "null", "-"],
        capture_output=True, text=True, check=True,
    )
    lufs = float(re.findall(r"I:\s*(-?\d+\.\d+)\s*LUFS", eb.stderr)[-1])
    dbtp = float(re.findall(r"Peak:\s*(-?\d+\.\d+)\s*dBFS", eb.stderr)[-1])
    return {"lufs": lufs, "dbtp": dbtp, "driftMs": drift_ms}

def local_media(artifact: dict) -> tuple[str, str | None]:
    """s3:// artifacts are fetched via the dispatch presigned GET before ffprobe."""
    path_str = artifact["localPhysicalPath"]
    if not path_str.startswith("s3://"):
        return path_str, None
    url = artifact.get("presignedGetUrl")
    if not url:
        raise RuntimeError(f"s3:// artifact without presignedGetUrl: {path_str}")
    tmp = RESULTS_PATH.parent / "downloads" / f"{artifact['sha256']}.mp4"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    urllib.request.urlretrieve(url, tmp)
    return str(tmp), str(tmp)

def build_payload(idx: int) -> dict:
    ctype = CONTENT_TYPES[idx % len(CONTENT_TYPES)]
    topic = TOPICS[idx % len(TOPICS)]
    job_id = f"fleet-{RUN_ID}-{idx:04d}-{ctype}"
    duration = 15 + (idx % 46)
    return {
        "jobId": job_id,
        "topic": f"{topic} ({ctype} #{idx})",
        "duration": duration,
        "localRenderIntent": {
            "project_id": f"proj_{job_id}",
            "title": f"{topic} ({ctype} #{idx})",
            "contentType": "QUIZ_SHORTS",
            "voiceId": "af_heart" if idx % 2 == 0 else "af_bella",
            "quizData": {
                "topic": topic,
                "questions": [
                    {
                        "question": f"{ctype.title()} #{idx}: Key fact about {topic} part {q+1}?",
                        "options": ["Alpha", "Beta", "Gamma", "Delta"],
                        "answer": "Alpha",
                        "answerIndex": 0,
                        "explanation": f"In {topic}, Alpha is verified for segment {q+1}.",
                    }
                    for q in range(3)
                ],
            },
        },
    }

def run_job(idx: int) -> dict:
    payload = build_payload(idx)
    t0 = time.perf_counter()
    last_err = ""
    for attempt in range(1, MAX_JOB_ATTEMPTS + 1):
        payload["attemptId"] = attempt
        code, body = 599, {}
        for _ in range(30):
            code, body = http_json(f"{BASE}/api/rendering/instabox/dispatch", method="POST", payload=payload, timeout=600)
            if code == 503:
                time.sleep(2)
                continue
            break
        if code == 200 and body.get("success"):
            cas_path, tmp_media = local_media(body["artifact"])
            try:
                media = measure_media(cas_path)
            finally:
                if tmp_media:
                    Path(tmp_media).unlink(missing_ok=True)
            f06 = body["verifierResult"]["status"]
            f07 = body["f07Audit"]["overallStatus"]
            passed = (
                f06 == "PASS" and f07 == "PASSED"
                and abs(media["lufs"] - (-14.0)) <= 1.0
                and media["dbtp"] <= -1.0
                and media["driftMs"] <= 40.0
            )
            if passed:
                return {
                    "idx": idx,
                    "jobId": payload["jobId"],
                    "passed": True,
                    "attempt": attempt,
                    "providerId": body["receipt"]["providerId"],
                    "sha256": body["artifact"]["sha256"],
                    "bytes": body["artifact"]["byteLength"],
                    "latencySec": round(time.perf_counter() - t0, 2),
                    "f06": f06,
                    "f07": f07,
                    **media,
                }
            last_err = f"gate_fail f06={f06} f07={f07} media={media}"
        else:
            last_err = f"http={code} err={str(body.get('error', body))[:200]}"
    return {
        "idx": idx,
        "jobId": payload["jobId"],
        "passed": False,
        "dlq": True,
        "attempt": MAX_JOB_ATTEMPTS,
        "latencySec": round(time.perf_counter() - t0, 2),
        "error": last_err,
    }

def main():
    # Drain box2 so it is never disturbed
    c, b = http_json(f"{BASE}/api/rendering/instabox/dispatch", method="POST", payload={"action": "drain", "targetNodeId": "box2"})
    print(f"Drain box2: http={c} {b}", flush=True)

    # Verify 9 workers
    c, b = http_json(f"{BASE}/api/rendering/instabox/dispatch")
    ready = [n["nodeId"] for n in b.get("nodes", []) if n.get("eligibleInPool") and not n.get("isDraining")]
    print(f"Eligible fleet nodes ({len(ready)}): {ready}", flush=True)

    done = set()
    if RESULTS_PATH.exists():
        for line in RESULTS_PATH.read_text().splitlines():
            if line.strip():
                r = json.loads(line)
                if r.get("passed"):
                    done.add(r["idx"])
    todo = [i for i in range(TOTAL_JOBS) if i not in done]
    print(f"Starting fleet-1000 RUN_ID={RUN_ID} todo={len(todo)}/{TOTAL_JOBS} concurrency={CONCURRENCY}", flush=True)

    t_wall = time.perf_counter()
    completed = len(done)
    with ThreadPoolExecutor(max_workers=CONCURRENCY) as ex:
        futs = {ex.submit(run_job, i): i for i in todo}
        for fut in as_completed(futs):
            res = fut.result()
            with LOCK:
                with RESULTS_PATH.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(res) + "\n")
                completed += 1
                if completed % 10 == 0 or not res.get("passed"):
                    print(f"[{completed}/{TOTAL_JOBS}] idx={res['idx']} passed={res['passed']} node={res.get('providerId','-')} lat={res.get('latencySec')}s", flush=True)

    all_recs = [json.loads(l) for l in RESULTS_PATH.read_text().splitlines() if l.strip()]
    passed_recs = [r for r in all_recs if r.get("passed")]
    lats = sorted(r["latencySec"] for r in passed_recs)
    def pct(p):
        return lats[min(len(lats)-1, int(len(lats)*p))] if lats else 0
    summary = {
        "run_id": RUN_ID,
        "total": len(all_recs),
        "passed": len(passed_recs),
        "dlq": sum(1 for r in all_recs if not r.get("passed")),
        "wall_sec": round(time.perf_counter() - t_wall, 1),
        "p50": pct(0.50),
        "p95": pct(0.95),
        "p99": pct(0.99),
        "by_node": dict(Counter(r.get("providerId", "none") for r in passed_recs)),
    }
    SUMMARY_PATH.write_text(json.dumps(summary, indent=2))
    print("FLEET_1000_DONE", json.dumps(summary), flush=True)

if __name__ == "__main__":
    main()
