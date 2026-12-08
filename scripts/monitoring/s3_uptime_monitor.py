#!/usr/bin/env python3
"""Durable S3 control-plane & fleet health monitor for box1."""

import datetime
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

STATE_DIR = Path(os.environ.get("SHORTFORGE_MONITOR_DIR", "/var/lib/shortforge"))
UPTIME_LOG = STATE_DIR / "s3-uptime.jsonl"
ALERT_LOG = STATE_DIR / "alerts.jsonl"
BASE_URL = os.environ.get("SHORTFORGE_CONTROL_PLANE_URL", "http://127.0.0.1:3000").rstrip("/")
ENV_FILE = Path(os.environ.get("SHORTFORGE_ENV_FILE", "/data/workspace/ShortForge/apps/web/.env.local"))
INTERVAL_SEC = max(10, int(os.environ.get("SHORTFORGE_MONITOR_INTERVAL_SEC", "30")))

CORE_SUBSYSTEMS = ("ai-capability-router", "local-renderer", "sqlite-persistence")
UNCONFIGURED_INTEGRATIONS = ("google-drive", "youtube-publisher")
ACTIVE_FLEET_ROSTER = {"box3", "box4", "box5", "box6", "box7", "box8", "box10", "box11", "box12", "box13"}
STALE_HEARTBEAT_SEC = 300


def load_admin_secret() -> str:
    if not ENV_FILE.exists():
        return ""
    for line in ENV_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
        if line.startswith("INSTABOX_CONTROL_PLANE_ADMIN_SECRET="):
            return line.split("=", 1)[1].strip()
    return ""


def append_jsonl(path: Path, record: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record) + "\n")


def probe_once(admin_secret: str) -> None:
    now = datetime.datetime.now(datetime.timezone.utc)
    ts = now.isoformat()
    t0 = time.perf_counter()

    uptime_rec: dict = {
        "ts": ts,
        "httpStatus": None,
        "latencyMs": None,
        "coreHealthy": False,
        "unconfigured": {},
    }
    alerts: list[dict] = []

    try:
        with urllib.request.urlopen(f"{BASE_URL}/api/health", timeout=5) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            uptime_rec["httpStatus"] = resp.status
            uptime_rec["latencyMs"] = round((time.perf_counter() - t0) * 1000, 2)
            deps = body.get("dependencies") or {}
            uptime_rec["coreHealthy"] = all((deps.get(k) or {}).get("status") == "healthy" for k in CORE_SUBSYSTEMS)
            uptime_rec["unconfigured"] = {k: (deps.get(k) or {}).get("status") for k in UNCONFIGURED_INTEGRATIONS}
            if not uptime_rec["coreHealthy"]:
                alerts.append({"ts": ts, "rule": "CORE_SUBSYSTEM_UNHEALTHY", "deps": deps})
    except Exception as exc:
        uptime_rec["latencyMs"] = round((time.perf_counter() - t0) * 1000, 2)
        uptime_rec["error"] = str(exc)[:200]
        alerts.append({"ts": ts, "rule": "CONTROL_PLANE_DOWN", "error": uptime_rec["error"]})

    if admin_secret:
        try:
            req = urllib.request.Request(
                f"{BASE_URL}/api/rendering/instabox/dispatch",
                headers={"Authorization": f"Bearer {admin_secret}"},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                fleet = json.loads(resp.read().decode("utf-8"))
                nodes = [n for n in (fleet.get("nodes") or []) if n.get("nodeId") in ACTIVE_FLEET_ROSTER]
                healthy = [n["nodeId"] for n in nodes if (n.get("health") or {}).get("state") == "HEALTHY"]
                uptime_rec["fleetHealthy"] = len(healthy)
                if len(healthy) < len(ACTIVE_FLEET_ROSTER):
                    alerts.append({
                        "ts": ts,
                        "rule": "FLEET_HEALTHY_DROP",
                        "healthyCount": len(healthy),
                        "expected": len(ACTIVE_FLEET_ROSTER),
                    })
                for node in nodes:
                    hb = node.get("lastHeartbeatAt")
                    if hb:
                        hb_dt = datetime.datetime.fromisoformat(hb.replace("Z", "+00:00"))
                        age_sec = (now - hb_dt).total_seconds()
                        if age_sec > STALE_HEARTBEAT_SEC:
                            alerts.append({
                                "ts": ts,
                                "rule": "HEARTBEAT_STALE",
                                "nodeId": node.get("nodeId"),
                                "ageSec": round(age_sec, 1),
                            })
        except Exception as exc:
            alerts.append({"ts": ts, "rule": "FLEET_POLL_FAILED", "error": str(exc)[:200]})

    append_jsonl(UPTIME_LOG, uptime_rec)
    for alert in alerts:
        append_jsonl(ALERT_LOG, alert)


def main() -> None:
    admin_secret = load_admin_secret()
    while True:
        probe_once(admin_secret)
        time.sleep(INTERVAL_SEC)


if __name__ == "__main__":
    main()
