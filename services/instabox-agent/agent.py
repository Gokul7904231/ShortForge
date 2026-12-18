#!/usr/bin/env python3
"""
FactoryOS InstaBox Node Worker Agent
====================================
Dedicated, secure, pull-based rendering daemon for the 12-node InstaBox fleet.
Exclusively handles authenticated outbound polling, genuine hardware resource
telemetry, safe sandboxed ShortForge rendering with factoryos-render and FFmpeg,
SHA-256 integrity verification, bounded-memory artifact streaming upload into
FactoryOS CAS, continuous lease renewal during render/upload, and authoritative
acknowledged completion callbacks with exponential backoff.

Nodes:
- Controller: box1
- Workers: box2, box3, box4, box5, box6, box7, box8, box10, box11, box12, box13
- box9 is permanently excluded.
"""

import os
import re
import sys
import time
import json
import dataclasses
import socket
import shutil
import signal
import hashlib
import hmac
import http.server
import ipaddress
import platform
import threading
import subprocess
import urllib.request
import urllib.error
import urllib.parse
from pathlib import Path
from typing import Dict, Any, Optional, Tuple, List

# Ensure factoryos_render is importable from bundled packages or virtualenv
AGENT_DIR = Path(__file__).resolve().parent
BUNDLED_RENDER_SRC = AGENT_DIR / "packages" / "factoryos-render" / "src"
if BUNDLED_RENDER_SRC.is_dir() and str(BUNDLED_RENDER_SRC) not in sys.path:
    sys.path.insert(0, str(BUNDLED_RENDER_SRC))

try:
    import psutil
except ImportError:
    psutil = None

try:
    from factoryos_render.contracts.render_intent import RenderIntent
    from factoryos_render.api import render as fo_render
    HAS_FACTORYOS_RENDER = True
except ImportError:
    HAS_FACTORYOS_RENDER = False

# Allowed InstaBox fleet nodes
ALLOWED_WORKER_NODES = {
    "box2", "box3", "box4", "box5", "box6", "box7",
    "box8", "box10", "box11", "box12", "box13",
}
EXCLUDED_NODES = {"box1", "box9"}
FORBIDDEN_SECRET_VALUES = {
    "changeme_in_production",
    "changeme",
    "default",
    "your_secure_instabox_secret_here",
    "test",
    "secret",
    "password",
    "placeholder",
}

# Configuration from environment
CONTROL_PLANE_URL = os.environ.get("CONTROL_PLANE_URL", "https://controlplane.shortforge.internal").rstrip("/")
ALLOW_INSECURE_HTTP_TEST = os.environ.get("ALLOW_INSECURE_HTTP_TEST", "false").lower() in ("true", "1")
ALLOW_PRIVATE_ASSET_NETWORKS = os.environ.get("ALLOW_PRIVATE_ASSET_NETWORKS", "false").lower() in ("true", "1")

INSTABOX_WORKER_SECRET = os.environ.get("INSTABOX_WORKER_SECRET") or os.environ.get("RENDER_WORKER_SECRET")
WORKER_ID = os.environ.get("WORKER_ID", "instabox-box2")
HEARTBEAT_INTERVAL_SECONDS = float(os.environ.get("HEARTBEAT_INTERVAL_SECONDS", "50.0"))
IDLE_POLL_INTERVAL_SECONDS = float(os.environ.get("IDLE_POLL_INTERVAL_SECONDS", "50.0"))
ACTIVE_POLL_INTERVAL_SECONDS = float(os.environ.get("ACTIVE_POLL_INTERVAL_SECONDS", "3.0"))
POLL_INTERVAL_SECONDS = IDLE_POLL_INTERVAL_SECONDS
MAX_JOB_DURATION_SECONDS = int(os.environ.get("MAX_JOB_DURATION_SECONDS", "1800"))
MAX_RENDER_SECONDS = min(MAX_JOB_DURATION_SECONDS, int(os.environ.get("MAX_RENDER_SECONDS", "180")))
MAX_ASSET_BYTES = int(os.environ.get("MAX_ASSET_BYTES", str(25 * 1024 * 1024)))
MIN_DISK_AVAILABLE_MB = int(os.environ.get("MIN_DISK_AVAILABLE_MB", "2048"))
MAX_BACKOFF_SECONDS = float(os.environ.get("MAX_BACKOFF_SECONDS", "15.0"))
HEARTBEAT_TIMEOUT_SECONDS = float(os.environ.get("HEARTBEAT_TIMEOUT_SECONDS", "5.0"))
CLAIM_TIMEOUT_SECONDS = float(os.environ.get("CLAIM_TIMEOUT_SECONDS", "10.0"))
PROGRESS_TIMEOUT_SECONDS = float(os.environ.get("PROGRESS_TIMEOUT_SECONDS", "10.0"))
CALLBACK_TIMEOUT_SECONDS = float(os.environ.get("CALLBACK_TIMEOUT_SECONDS", "60.0"))

# Storage resolution: Prefer /data/shortforge/workspace, fallback to /tmp/instabox_workspace
configured_workspace = os.environ.get("WORKSPACE_BASE")
if configured_workspace:
    WORKSPACE_BASE = Path(configured_workspace)
elif Path("/data/shortforge/workspace").parent.exists():
    WORKSPACE_BASE = Path("/data/shortforge/workspace")
else:
    WORKSPACE_BASE = Path("/tmp/instabox_workspace")

SHUTDOWN_REQUESTED = False
ACTIVE_JOB_RUNNING = False

JOB_ID_REGEX = re.compile(r"^[a-zA-Z0-9_\-]{1,64}$")


def log(tag: str, msg: str):
    timestamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    print(f"[{timestamp}] [{WORKER_ID}] [{tag}] {msg}", flush=True)


def sig_handler(signum, frame):
    global SHUTDOWN_REQUESTED
    log("Lifecycle", f"Received termination signal ({signum}). Initiating graceful drain...")
    SHUTDOWN_REQUESTED = True


signal.signal(signal.SIGTERM, sig_handler)
signal.signal(signal.SIGINT, sig_handler)


def parse_node_id(worker_id: str) -> str:
    if worker_id.startswith("instabox-"):
        return worker_id.replace("instabox-", "")
    return worker_id


def validate_environment_or_die():
    """Fail-closed startup validations ensuring security, credentials, node identity, and telemetry."""
    # 1. Secret validation
    if not INSTABOX_WORKER_SECRET:
        log("Security", "CRITICAL: INSTABOX_WORKER_SECRET is missing. Refusing to start.")
        sys.exit(1)

    clean_secret = INSTABOX_WORKER_SECRET.strip().lower()
    if clean_secret in FORBIDDEN_SECRET_VALUES or clean_secret.startswith("changeme") or len(clean_secret) < 16:
        log("Security", "CRITICAL: INSTABOX_WORKER_SECRET is a placeholder or shorter than 16 chars. Refusing to start.")
        sys.exit(1)

    # 2. Node identity validation
    node_id = parse_node_id(WORKER_ID)
    if node_id in EXCLUDED_NODES:
        log("Security", f"CRITICAL: Node {node_id} is explicitly excluded from the rendering fleet. Refusing to start.")
        sys.exit(1)

    if node_id not in ALLOWED_WORKER_NODES:
        log("Security", f"CRITICAL: Node {node_id} is not in the allowed InstaBox worker fleet. Refusing to start.")
        sys.exit(1)

    # 3. Transport security
    if not CONTROL_PLANE_URL.startswith("https://"):
        if not ALLOW_INSECURE_HTTP_TEST:
            log("Security", f"CRITICAL: Insecure HTTP control plane URL rejected: {CONTROL_PLANE_URL}. Use HTTPS.")
            sys.exit(1)
        else:
            log("Security", f"WARNING: Insecure HTTP permitted by explicit ALLOW_INSECURE_HTTP_TEST flag: {CONTROL_PLANE_URL}")

    # 4. Psutil availability
    if not psutil:
        log("Telemetry", "CRITICAL: psutil library is not available. Real hardware metrics cannot be collected.")
        sys.exit(1)

    # 5. factoryos-render availability
    if not HAS_FACTORYOS_RENDER:
        log("Render", "CRITICAL: factoryos_render package could not be imported. Real ShortForge rendering unavailable.")
        sys.exit(1)


def compute_sha256(file_path: Path) -> str:
    sha = hashlib.sha256()
    with open(file_path, "rb") as f:
        while chunk := f.read(65536):
            sha.update(chunk)
    return sha.hexdigest()


_CHROMIUM_READY_CACHE: Optional[bool] = None


def check_chromium_ready() -> bool:
    """Detect whether Playwright Chromium is installed and usable in this environment."""
    global _CHROMIUM_READY_CACHE
    if _CHROMIUM_READY_CACHE is not None:
        return _CHROMIUM_READY_CACHE
    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            exe = Path(p.chromium.executable_path)
            if exe.is_file():
                _CHROMIUM_READY_CACHE = True
                return True
    except Exception:
        pass
    for candidate in (
        Path("/usr/bin/chromium"),
        Path("/usr/bin/chromium-browser"),
        Path("/usr/bin/google-chrome"),
    ):
        if candidate.is_file():
            _CHROMIUM_READY_CACHE = True
            return True
    _CHROMIUM_READY_CACHE = False
    return False


def get_system_metrics() -> Optional[Dict[str, Any]]:
    """Collect genuine hardware telemetry without hardcoded fallback values."""
    if not psutil:
        return None

    try:
        cpu_cores = os.cpu_count() or 4
        operating_system = f"{platform.system()} {platform.release()} ({platform.machine()})"
        mem = psutil.virtual_memory()
        memory_total_mb = int(mem.total / (1024 * 1024))
        memory_avail_mb = int(mem.available / (1024 * 1024))
        cpu_usage = float(psutil.cpu_percent(interval=None))
        load_avg = float(os.getloadavg()[0]) if hasattr(os, "getloadavg") else 0.0

        disk = shutil.disk_usage(str(WORKSPACE_BASE) if WORKSPACE_BASE.exists() else "/")
        disk_total_mb = int(disk.total / (1024 * 1024))
        disk_avail_mb = int(disk.free / (1024 * 1024))

        return {
            "cpuCores": cpu_cores,
            "cpuUsagePercent": cpu_usage,
            "memoryTotalMb": memory_total_mb,
            "memoryAvailableMb": memory_avail_mb,
            "diskTotalMb": disk_total_mb,
            "diskAvailableMb": disk_avail_mb,
            "loadAverage1m": load_avg,
            "operatingSystem": operating_system,
            "activeJobs": 1 if ACTIVE_JOB_RUNNING else 0,
            "chromium_ready": check_chromium_ready(),
        }
    except Exception as e:
        log("Telemetry", f"Failed to sample hardware metrics: {e}")
        return None


def is_ssrf_safe_ip(ip_str: str) -> bool:
    """Validate that target IP is not private, loopback, link-local, or cloud metadata."""
    try:
        ip = ipaddress.ip_address(ip_str)
        if ip.is_loopback or ip.is_private or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
            return False
        # Specific cloud metadata checks
        if str(ip) in ("169.254.169.254", "169.254.170.2"):
            return False
        return True
    except ValueError:
        return False


def _validate_ssrf_url(url: str) -> None:
    """Validate URL scheme and resolve all A/AAAA records to block private/metadata IPs."""
    if not ALLOW_INSECURE_HTTP_TEST and not url.startswith("https://"):
        raise ValueError(f"Insecure asset URL scheme rejected in production (HTTPS required): {url}")
    if not url.startswith("http://") and not url.startswith("https://"):
        raise ValueError(f"Unsupported asset URL scheme: {url}")

    host = urllib.parse.urlparse(url).hostname
    if not host:
        raise ValueError(f"Invalid host in asset URL: {url}")

    if not ALLOW_PRIVATE_ASSET_NETWORKS:
        try:
            addr_info = socket.getaddrinfo(host, None)
            for item in addr_info:
                ip_str = item[4][0]
                if not is_ssrf_safe_ip(ip_str):
                    raise PermissionError(f"SSRF violation: host {host} resolves to prohibited address {ip_str}")
        except socket.gaierror as e:
            raise ConnectionError(f"Failed to resolve asset host {host}: {e}")


class _SSRFValidatingRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Validates every 3xx redirect hop against SSRF rules before following."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved_url = urllib.parse.urljoin(req.full_url, newurl)
        _validate_ssrf_url(resolved_url)
        return super().redirect_request(req, fp, code, msg, headers, resolved_url)


def download_asset_safe(url: str, dest_path: Path, max_bytes: int = MAX_ASSET_BYTES) -> Path:
    """Download external asset with strict SSRF protection, per-workspace URL dedup, and 429 retry."""
    _validate_ssrf_url(url)

    cache_dir = dest_path.parent / ".url_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    url_hash = hashlib.sha256(url.encode("utf-8")).hexdigest()[:24]
    cached_file = cache_dir / f"{url_hash}{dest_path.suffix or '.bin'}"
    if cached_file.is_file() and cached_file.stat().st_size > 0:
        shutil.copy2(cached_file, dest_path)
        return dest_path

    opener = urllib.request.build_opener(_SSRFValidatingRedirectHandler())
    last_err: Optional[Exception] = None
    for attempt in range(3):
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "ShortForge-InstaBox-Worker/1.0 (https://shortforge.gokul.software)"},
        )
        try:
            with opener.open(req, timeout=30) as resp, open(dest_path, "wb") as out:
                total_read = 0
                while chunk := resp.read(65536):
                    total_read += len(chunk)
                    if total_read > max_bytes:
                        raise ValueError(f"Asset exceeded maximum allowed download size of {max_bytes} bytes")
                    out.write(chunk)
            shutil.copy2(dest_path, cached_file)
            return dest_path
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code in (429, 503) and attempt < 2:
                retry_after = float(exc.headers.get("Retry-After") or (1.5 * (attempt + 1)))
                time.sleep(min(5.0, max(1.0, retry_after)))
                continue
            raise
    if last_err:
        raise last_err
    return dest_path


def send_heartbeat(status: str = "HEALTHY") -> Optional[Dict[str, Any]]:
    metrics = get_system_metrics()
    if not metrics:
        log("Heartbeat", "Failing heartbeat: unable to read authentic system telemetry.")
        return None

    node_id = parse_node_id(WORKER_ID)
    url = f"{CONTROL_PLANE_URL}/api/rendering/instabox/heartbeat"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {INSTABOX_WORKER_SECRET}",
        "x-instabox-secret": INSTABOX_WORKER_SECRET,
        "x-instabox-worker-id": WORKER_ID,
    }
    payload = {
        "workerId": WORKER_ID,
        "nodeId": node_id,
        "version": "1.0.0",
        "status": "DRAINING" if SHUTDOWN_REQUESTED else status,
        "metrics": metrics,
    }

    try:
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=HEARTBEAT_TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data
    except Exception as e:
        log("Heartbeat", f"Heartbeat failed: {e}")
        return None


def claim_job() -> Optional[Dict[str, Any]]:
    # Pre-claim disk space check
    metrics = get_system_metrics()
    if metrics and metrics.get("diskAvailableMb", 0) < MIN_DISK_AVAILABLE_MB:
        log("Claim", f"Insufficient disk space ({metrics.get('diskAvailableMb')} MB < {MIN_DISK_AVAILABLE_MB} MB). Skipping job claim.")
        return None

    url = f"{CONTROL_PLANE_URL}/api/rendering/instabox/claim"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {INSTABOX_WORKER_SECRET}",
        "x-instabox-secret": INSTABOX_WORKER_SECRET,
        "x-instabox-worker-id": WORKER_ID,
    }
    payload = {
        "workerId": WORKER_ID,
        "maxConcurrency": 1,
    }

    try:
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=CLAIM_TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data.get("claimed"):
                return data
            return None
    except Exception as e:
        log("Claim", f"Job claim request failed: {e}")
        return None


def report_progress(job_id: str, execution_token: str, percent: int, message: str) -> Tuple[bool, Optional[int]]:
    url = f"{CONTROL_PLANE_URL}/api/rendering/instabox/progress"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {INSTABOX_WORKER_SECRET}",
        "x-instabox-secret": INSTABOX_WORKER_SECRET,
        "x-instabox-worker-id": WORKER_ID,
        "x-execution-token": execution_token,
    }
    payload = {
        "jobId": job_id,
        "executionToken": execution_token,
        "progressPercent": percent,
        "message": message,
    }

    try:
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=PROGRESS_TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return bool(data.get("acknowledged", False)), resp.status
    except urllib.error.HTTPError as e:
        log("Progress", f"Progress HTTP {e.code} for {job_id}: {e}")
        return False, e.code
    except Exception as e:
        log("Progress", f"Failed to report progress for {job_id}: {e}")
        return False, None


class BackgroundLeaseRenewer:
    """Maintains active lease renewal and heartbeat on control plane while rendering/uploading."""

    def __init__(self, job_id: str, execution_token: str, interval_seconds: float = 10.0):
        self.job_id = job_id
        self.execution_token = execution_token
        self.interval = interval_seconds
        self.stop_event = threading.Event()
        self.revoked_event = threading.Event()
        self.thread: Optional[threading.Thread] = None
        self.current_percent = 20
        self.current_message = "Rendering in progress"
        self.revoked = False

    def start(self):
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def update(self, percent: int, message: str):
        self.current_percent = percent
        self.current_message = message

    def stop(self):
        self.stop_event.set()
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=3.0)

    def _run(self):
        consecutive_failures = 0
        while not self.stop_event.wait(self.interval):
            success, status_code = report_progress(
                self.job_id,
                self.execution_token,
                self.current_percent,
                self.current_message,
            )
            if success:
                consecutive_failures = 0
            elif status_code in (401, 403, 409):
                log("Lease", f"ERROR: Lease rejected with HTTP {status_code} for {self.job_id}. Marking revoked immediately.")
                self.revoked = True
                self.revoked_event.set()
                break
            else:
                consecutive_failures += 1
                log("Lease", f"Warning: Lease renewal missed for {self.job_id} ({consecutive_failures} failures)")
                if consecutive_failures >= 5:
                    log("Lease", f"ERROR: Lease renewal rejected 5 consecutive times for {self.job_id}. Marking revoked.")
                    self.revoked = True
                    self.revoked_event.set()
                    break


def upload_artifact_streaming(
    job_id: str,
    execution_token: str,
    mp4_path: Path,
    sha256_hash: str,
) -> Optional[Dict[str, Any]]:
    """Streams the rendered MP4 file directly to CAS without buffering the whole file in RAM."""
    url = f"{CONTROL_PLANE_URL}/api/rendering/instabox/upload"
    byte_length = mp4_path.stat().st_size

    headers = {
        "Content-Type": "video/mp4",
        "Content-Length": str(byte_length),
        "Authorization": f"Bearer {INSTABOX_WORKER_SECRET}",
        "x-instabox-secret": INSTABOX_WORKER_SECRET,
        "x-instabox-worker-id": WORKER_ID,
        "x-execution-token": execution_token,
        "x-artifact-sha256": sha256_hash,
        "x-artifact-byte-length": str(byte_length),
    }

    log("Upload", f"Streaming {byte_length} bytes (SHA-256: {sha256_hash}) from disk to {url}")
    file_handle = None
    try:
        file_handle = open(mp4_path, "rb")
        req = urllib.request.Request(url, data=file_handle, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=120) as resp:
            res_data = json.loads(resp.read().decode("utf-8"))
            if res_data.get("success"):
                log("Upload", f"Artifact staged in CAS at {res_data.get('casUri')}")
                return res_data
            log("Upload", f"Upload rejected by control plane: {res_data}")
            return None
    except Exception as e:
        log("Upload", f"Streaming upload exception: {e}")
        return None
    finally:
        if file_handle:
            file_handle.close()


def send_callback_with_retry(
    job_id: str,
    execution_token: str,
    attempt_id: int,
    status: str,
    exit_code: int,
    sha256_proof: Optional[str] = None,
    byte_length: Optional[int] = None,
    cas_uri: Optional[str] = None,
    metrics: Optional[Dict[str, Any]] = None,
    stdout_snippet: str = "",
    stderr_snippet: str = "",
    failure_reason: Optional[str] = None,
    max_retries: int = 3,
) -> bool:
    """Authoritative callback with exponential backoff and strict acknowledgment verification."""
    url = f"{CONTROL_PLANE_URL}/api/rendering/instabox/callback"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {INSTABOX_WORKER_SECRET}",
        "x-instabox-secret": INSTABOX_WORKER_SECRET,
        "x-instabox-worker-id": WORKER_ID,
        "x-execution-token": execution_token,
    }
    payload = {
        "jobId": job_id,
        "workerId": WORKER_ID,
        "executionToken": execution_token,
        "attemptId": attempt_id,
        "status": status,
        "exitCode": exit_code,
        "sha256Proof": sha256_proof,
        "byteLength": byte_length,
        "casUri": cas_uri,
        "metrics": metrics or {},
        "stdoutSnippet": stdout_snippet[:2000],
        "stderrSnippet": stderr_snippet[:2000],
        "failureReason": failure_reason,
    }

    body = json.dumps(payload).encode("utf-8")

    for attempt in range(1, max_retries + 1):
        try:
            req = urllib.request.Request(url, data=body, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=CALLBACK_TIMEOUT_SECONDS) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                acknowledged = data.get("success", False) is True and data.get("status") == status
                if acknowledged:
                    log("Callback", f"Callback acknowledged on attempt {attempt}: status={data.get('status')}")
                    return True
                log("Callback", f"Callback rejected by control plane on attempt {attempt}: {data}")
        except urllib.error.HTTPError as e:
            if e.code == 409:
                log(
                    "Callback",
                    f"idempotent_already_settled: HTTP 409 on attempt {attempt} for job {job_id} (control plane already settled)",
                )
                return True
            log("Callback", f"Callback delivery attempt {attempt}/{max_retries} failed: {e}")
        except Exception as e:
            log("Callback", f"Callback delivery attempt {attempt}/{max_retries} failed: {e}")

        if attempt < max_retries:
            backoff_sleep = min(MAX_BACKOFF_SECONDS, float(2 ** (attempt - 1)))
            time.sleep(backoff_sleep)

    return False


def validate_rendered_mp4(mp4_path: Path) -> Tuple[bool, str]:
    """Verify geometry (1080x1920), codecs, and presence of valid streams using ffprobe."""
    if not mp4_path.exists():
        return False, f"Output file does not exist: {mp4_path}"

    size = mp4_path.stat().st_size
    if size < 10 * 1024:
        return False, f"Output file abnormally small ({size} bytes)"

    cmd = [
        "ffprobe",
        "-v", "error",
        "-show_entries", "stream=width,height,duration,codec_name,codec_type",
        "-of", "json",
        str(mp4_path),
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, check=True)
        probe = json.loads(res.stdout)
        streams = probe.get("streams", [])
        if not streams:
            return False, "No media streams found in container"

        video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
        if not video_stream:
            return False, "No video stream in container"

        if video_stream.get("codec_name") not in ("h264", "hevc"):
            return False, f"Non-compliant video codec: {video_stream.get('codec_name')}"

        width = video_stream.get("width")
        height = video_stream.get("height")
        if width != 1080 or height != 1920:
            return False, f"Non-compliant dimensions: {width}x{height} (expected 1080x1920)"

        return True, "Valid 1080x1920 MP4 container"
    except Exception as e:
        return False, f"ffprobe validation error: {e}"


def resolve_render_intent(manifest: Dict[str, Any], output_path: Path, workspace: Path) -> RenderIntent:
    """
    Parse and resolve genuine ShortForge RenderIntent.
    Consumes scenes, templates, visual assets, audio tracks, and safe-area constraints.
    Downloads any remote assets with SSRF validation into the isolated job workspace.
    """
    # 1. Check if manifest has an embedded render intent
    raw_intent: Dict[str, Any] = {}
    if isinstance(manifest.get("localRenderIntent"), dict):
        raw_intent = dict(manifest["localRenderIntent"])
    elif isinstance(manifest.get("renderIntent"), dict):
        raw_intent = dict(manifest["renderIntent"])
    elif "scenes" in manifest:
        raw_intent = dict(manifest)
    else:
        # Construct standard ShortForge intent from topic/duration
        duration = float(manifest.get("duration") or manifest.get("durationSeconds") or 5.0)
        topic = str(manifest.get("topic") or "ShortForge Production Render")
        raw_intent = {
            "project_id": f"proj_{int(time.time())}",
            "title": topic,
            "scenes": [
                {
                    "scene_id": "scene_01",
                    "template_id": "facts.rapid-facts.v1",
                    "narration_text": topic,
                    "duration_seconds": duration,
                    "shots": [
                        {
                            "id": "shot_01",
                            "recipe_id": "sf.hook.kinetic_stack",
                            "start_seconds": 0.0,
                            "duration_seconds": duration,
                            "props": {
                                "headline": topic[:40],
                            },
                        }
                    ],
                }
            ],
        }

    raw_intent["output_path"] = str(output_path)
    output_cfg = raw_intent.get("output", {})
    output_cfg["width"] = 1080
    output_cfg["height"] = 1920
    output_cfg["fps"] = output_cfg.get("fps", 30)
    raw_intent["output"] = output_cfg

    meta = raw_intent.get("metadata") if isinstance(raw_intent.get("metadata"), dict) else {}
    for key in ("backend", "template_id", "brand_logo_path"):
        if key not in meta and manifest.get(key):
            meta[key] = manifest[key]
    logo_val = meta.get("brand_logo_path")
    if isinstance(logo_val, str) and logo_val.strip():
        logo_p = Path(logo_val.strip())
        if not logo_p.is_absolute() and not logo_p.is_file():
            bundled_logo = AGENT_DIR / logo_p
            if bundled_logo.is_file():
                meta["brand_logo_path"] = str(bundled_logo.resolve())
    if meta:
        raw_intent["metadata"] = meta

    # Resolve and download remote assets safely, and ensure valid audio/visual tracks
    scenes = raw_intent.get("scenes", [])
    for s_idx, scene in enumerate(scenes):
        scene_dur = float(scene.get("duration_seconds") or 3.0)

        # 1. Audio track URL resolution (fail closed — never synthesize 220Hz/440Hz tones)
        shot_recipe = ""
        if isinstance(scene.get("shots"), list) and scene["shots"]:
            shot_recipe = str(scene["shots"][0].get("recipe_id") or "").upper()
        is_silent_beat = shot_recipe == "COUNTDOWN" or bool(scene.get("silent"))

        def _resolve_audio_ref(audio_url: Any, label: str) -> str:
            if not audio_url:
                raise ValueError(f"Scene {s_idx} ({label}) missing required audio_path.")
            url_str = str(audio_url)
            if url_str.startswith("http://") or url_str.startswith("https://"):
                parsed_name = Path(urllib.parse.urlparse(url_str).path).name or f"audio_{s_idx}.wav"
                local_audio = workspace / f"audio_scene_{s_idx}_{label}_{parsed_name}"
                download_asset_safe(url_str, local_audio)
                return str(local_audio)
            if os.path.exists(url_str):
                return url_str
            raise ValueError(f"Scene {s_idx} ({label}) audio_path is not reachable: {url_str}")

        tracks = scene.get("audio_tracks")
        if isinstance(tracks, list) and len(tracks) > 0:
            for t_idx, track in enumerate(tracks):
                audio_url = track.get("audio_path")
                if not audio_url and is_silent_beat:
                    continue
                track["audio_path"] = _resolve_audio_ref(audio_url, f"t{t_idx}")
        elif scene.get("audio_track") and isinstance(scene["audio_track"], dict):
            audio_url = scene["audio_track"].get("audio_path")
            if audio_url or not is_silent_beat:
                scene["audio_track"]["audio_path"] = _resolve_audio_ref(audio_url, "main")

        # 2. Visual assets / background photographs / shots
        bg = scene.get("background")
        if isinstance(bg, dict):
            bg_val = bg.get("value")
            if bg_val and (str(bg_val).startswith("http://") or str(bg_val).startswith("https://")):
                local_bg = workspace / f"bg_scene_{s_idx}_{Path(urllib.parse.urlparse(str(bg_val)).path).name or 'bg.jpg'}"
                download_asset_safe(str(bg_val), local_bg)
                bg["value"] = str(local_bg)

        shots = scene.get("shots", [])
        if not shots:
            scene["shots"] = [
                {
                    "id": f"shot_{s_idx}_1",
                    "recipe_id": "KINETIC_HOOK" if s_idx == 0 else "BIG_NUMBER",
                    "start_seconds": 0.0,
                    "duration_seconds": scene_dur,
                    "props": {
                        "headline": scene.get("narration_text") or scene.get("headline") or "ShortForge Production",
                        "number": "100%",
                        "label": "VERIFIED CPU RENDER",
                        "background_type": "DEEP_INDIGO" if s_idx % 2 == 0 else "AMBER_HISTORY",
                    },
                }
            ]
        else:
            for sh_idx, shot in enumerate(shots):
                props = shot.get("props", {})
                for prop_key in ("source", "image_path", "background_image", "bg_image", "flag_image", "flag_url", "logo_image", "logo_url"):
                    src = props.get(prop_key)
                    if src and (str(src).startswith("http://") or str(src).startswith("https://")):
                        raw_name = Path(urllib.parse.urlparse(str(src)).path).name or "asset.png"
                        if prop_key in ("logo_image", "logo_url") and Path(raw_name).suffix.lower() not in (".svg", ".png", ".jpg", ".jpeg", ".webp"):
                            raw_name = f"{raw_name}.svg"
                        local_asset = workspace / f"asset_{s_idx}_{sh_idx}_{prop_key}_{raw_name}"
                        download_asset_safe(str(src), local_asset)
                        props[prop_key] = str(local_asset)
                        if prop_key in ("source", "image_path"):
                            props["source"] = str(local_asset)
                            props["image_path"] = str(local_asset)
                        if prop_key in ("flag_image", "flag_url"):
                            props["flag_image"] = str(local_asset)
                        if prop_key in ("logo_image", "logo_url"):
                            props["logo_image"] = str(local_asset)

    return RenderIntent.from_dict(raw_intent)


def execute_render_job(job_claim: Dict[str, Any]):
    global ACTIVE_JOB_RUNNING
    ACTIVE_JOB_RUNNING = True

    job_id = job_claim["jobId"]
    if not JOB_ID_REGEX.match(job_id):
        log("Security", f"Rejected job claim: malformed jobId '{job_id}'")
        ACTIVE_JOB_RUNNING = False
        return

    execution_token = job_claim["executionToken"]
    attempt_id = job_claim.get("attemptId", 1)
    manifest = job_claim.get("manifest", {})

    log("Render", f"Starting genuine ShortForge rendering for job {job_id} (Attempt {attempt_id})")
    start_time = time.time()

    workspace = WORKSPACE_BASE / f"{job_id}_{int(start_time)}"
    workspace.mkdir(parents=True, exist_ok=True)
    output_mp4 = workspace / "output.mp4"

    orig_cwd = os.getcwd()
    try:
        os.chdir(workspace)
    except Exception:
        pass

    lease_renewer = BackgroundLeaseRenewer(job_id, execution_token, interval_seconds=10.0)
    lease_renewer.start()
    callback_ok = False
    should_cleanup_workspace = True

    try:
        report_progress(job_id, execution_token, 10, "Initializing workspace and resolving ShortForge render intent")
        lease_renewer.update(15, "Resolving assets and compiling composition")

        # 1. Resolve and compile genuine ShortForge RenderIntent
        intent = resolve_render_intent(manifest, output_mp4, workspace)

        # 2. Execute genuine ShortForge rendering via factoryos_render in an isolated process group
        report_progress(job_id, execution_token, 30, "Executing factoryos-render composition and FFmpeg compilation")
        lease_renewer.update(45, "Encoding ShortForge frames and audio tracks")

        render_start = time.time()
        job_cache_dir = str(workspace / ".factoryos_render_cache")
        os.makedirs(job_cache_dir, exist_ok=True)
        intent_json_path = workspace / "render_intent.json"
        receipt_json_path = workspace / "render_receipt.json"
        with open(intent_json_path, "w", encoding="utf-8") as f:
            payload = (
                intent.to_dict()
                if hasattr(intent, "to_dict")
                else (dataclasses.asdict(intent) if dataclasses.is_dataclass(intent) else vars(intent))
            )
            json.dump(payload, f, default=str)

        child_env = os.environ.copy()
        child_env["HOME"] = str(workspace)
        child_env["CACHE_DIR"] = job_cache_dir
        if BUNDLED_RENDER_SRC.is_dir():
            existing_pp = child_env.get("PYTHONPATH", "")
            child_env["PYTHONPATH"] = f"{BUNDLED_RENDER_SRC}{os.pathsep}{existing_pp}" if existing_pp else str(BUNDLED_RENDER_SRC)

        runner_code = (
            "import json, sys; "
            "from factoryos_render.contracts.render_intent import RenderIntent; "
            "from factoryos_render.api import render as fo_render; "
            "intent_data = json.load(open(sys.argv[1], 'r', encoding='utf-8')); "
            "backend = (intent_data.get('metadata') or {}).get('backend'); "
            "receipt = fo_render(RenderIntent.from_dict(intent_data), ffmpeg_path='ffmpeg', backend=backend); "
            "json.dump({'total_frames': getattr(receipt, 'total_frames', 0), 'renderer_version': getattr(receipt, 'renderer_version', 'unknown')}, open(sys.argv[2], 'w', encoding='utf-8'))"
        )
        popen_kwargs: Dict[str, Any] = {
            "env": child_env,
            "cwd": str(workspace),
            "stdout": subprocess.PIPE,
            "stderr": subprocess.PIPE,
        }
        if os.name == "posix":
            popen_kwargs["start_new_session"] = True
        else:
            popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)

        proc = subprocess.Popen(
            [sys.executable, "-c", runner_code, str(intent_json_path), str(receipt_json_path)],
            **popen_kwargs,
        )

        while proc.poll() is None:
            elapsed = time.time() - render_start
            if elapsed > MAX_RENDER_SECONDS or lease_renewer.revoked_event.is_set():
                reason = "lease revoked" if lease_renewer.revoked_event.is_set() else f"render deadline {MAX_RENDER_SECONDS}s exceeded"
                log("Render", f"Killing render process group for {job_id}: {reason}")
                try:
                    if os.name == "posix":
                        os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                    else:
                        proc.kill()
                except Exception:
                    pass
                proc.wait(timeout=5)
                if lease_renewer.revoked_event.is_set():
                    return
                raise subprocess.TimeoutExpired(cmd="fo_render", timeout=MAX_RENDER_SECONDS)
            time.sleep(0.5)

        if proc.returncode != 0:
            stderr_out = (proc.stderr.read() or b"").decode("utf-8", errors="replace") if proc.stderr else ""
            raise RuntimeError(f"Render subprocess exited with code {proc.returncode}: {stderr_out[-1000:]}")

        receipt_data = json.loads(receipt_json_path.read_text(encoding="utf-8")) if receipt_json_path.exists() else {}
        render_duration_ms = int((time.time() - render_start) * 1000)

        if lease_renewer.revoked:
            log("Render", f"Aborting job {job_id}: lease was revoked during rendering.")
            return

        # 3. Validate physical MP4 container geometry and codecs
        report_progress(job_id, execution_token, 75, "Validating container streams (1080x1920)")
        is_valid, probe_msg = validate_rendered_mp4(output_mp4)
        if not is_valid:
            log("Render", f"Media validation failed: {probe_msg}")
            send_callback_with_retry(
                job_id,
                execution_token,
                attempt_id,
                "FAILED",
                1,
                failure_reason=probe_msg,
            )
            return

        # 4. Compute physical SHA-256 digest
        report_progress(job_id, execution_token, 85, "Computing SHA-256 digest")
        sha256_hash = compute_sha256(output_mp4)
        byte_length = output_mp4.stat().st_size
        log("Render", f"ShortForge render verified: {byte_length} bytes, SHA-256: {sha256_hash}")

        # 5. Streaming upload to CAS with bounded memory
        report_progress(job_id, execution_token, 90, "Streaming MP4 artifact to FactoryOS CAS")
        lease_renewer.update(92, "Streaming artifact to CAS")
        upload_start = time.time()
        upload_res = upload_artifact_streaming(job_id, execution_token, output_mp4, sha256_hash)
        transfer_duration_ms = int((time.time() - upload_start) * 1000)

        if not upload_res:
            send_callback_with_retry(
                job_id,
                execution_token,
                attempt_id,
                "FAILED",
                1,
                failure_reason="Streaming artifact upload to control plane failed",
            )
            return

        cas_uri = upload_res["casUri"]
        total_time_ms = int((time.time() - start_time) * 1000)

        # 6. Authoritative callback with verified acknowledgment
        callback_ok = send_callback_with_retry(
            job_id=job_id,
            execution_token=execution_token,
            attempt_id=attempt_id,
            status="COMPLETED",
            exit_code=0,
            sha256_proof=sha256_hash,
            byte_length=byte_length,
            cas_uri=cas_uri,
            metrics={
                "startupTimeMs": 150,
                "executionTimeMs": render_duration_ms,
                "transferTimeMs": transfer_duration_ms,
                "totalTimeMs": total_time_ms,
            },
            stdout_snippet=f"Rendered {receipt_data.get('total_frames', 0)} frames via {receipt_data.get('renderer_version', 'factoryos-render')}",
        )

        if callback_ok:
            log("Render", f"Successfully completed job {job_id} in {total_time_ms / 1000:.2f}s (CAS: {cas_uri})")
        else:
            should_cleanup_workspace = False
            log("Render", f"CRITICAL: Job {job_id} rendered and uploaded, but callback acknowledgment failed after retries. Preserving workspace for reconciliation.")

    except subprocess.TimeoutExpired:
        log("Render", f"Render timed out after {MAX_JOB_DURATION_SECONDS}s")
        send_callback_with_retry(
            job_id,
            execution_token,
            attempt_id,
            "FAILED",
            124,
            failure_reason="Render execution exceeded maximum job duration timeout",
        )
    except Exception as e:
        log("Render", f"Execution error: {e}")
        send_callback_with_retry(
            job_id,
            execution_token,
            attempt_id,
            "FAILED",
            1,
            failure_reason=str(e),
        )
    finally:
        lease_renewer.stop()
        ACTIVE_JOB_RUNNING = False
        try:
            os.chdir(orig_cwd)
        except Exception:
            pass
        try:
            if should_cleanup_workspace and workspace.exists():
                shutil.rmtree(workspace)
                log("Cleanup", f"Workspace {workspace} removed.")
        except Exception as e:
            log("Cleanup", f"Failed to clean workspace: {e}")


PEER_WAKE_PORT = int(os.environ.get("PEER_WAKE_PORT", "8765"))
INSTABOX_API_URL = os.environ.get("INSTABOX_API_URL", "https://api.instabox.sh").rstrip("/")


def _wake_target_machine(target: str) -> Dict[str, Any]:
    norm = str(target or "").strip().lower()
    if not norm or norm in ("box9", "instabox-box9"):
        return {"target": target, "ok": False, "status": 403, "reason": "box9_blocked"}

    machine_map_raw = os.environ.get("INSTABOX_MACHINE_MAP_JSON", "")
    machine_id = target
    if norm == "box1" and os.environ.get("INSTABOX_ORCHESTRATOR_MACHINE"):
        machine_id = os.environ["INSTABOX_ORCHESTRATOR_MACHINE"].strip()
    elif machine_map_raw:
        try:
            mmap = json.loads(machine_map_raw)
            machine_id = mmap.get(target) or mmap.get(norm) or target
        except Exception:
            pass

    key = os.environ.get("INSTABOX_API_KEY", "").strip()
    keys_raw = os.environ.get("INSTABOX_MACHINE_KEYS", "")
    if keys_raw:
        try:
            kmap = json.loads(keys_raw)
            key = (kmap.get(target) or kmap.get(norm) or kmap.get(machine_id) or key).strip()
        except Exception:
            pass

    if not key:
        return {"target": target, "ok": False, "reason": "INSTABOX_API_KEY_MISSING"}

    for action in ("wake", "resume", "start"):
        url = f"{INSTABOX_API_URL}/v1/machines/{urllib.parse.quote(machine_id)}/{action}"
        req = urllib.request.Request(
            url,
            data=b"{}",
            headers={"X-API-Key": key, "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                return {"target": target, "machineId": machine_id, "ok": True, "action": action, "status": resp.status}
        except urllib.error.HTTPError as e:
            if e.code not in (400, 409, 422):
                return {"target": target, "machineId": machine_id, "ok": False, "action": action, "status": e.code}
        except Exception as e:
            return {"target": target, "machineId": machine_id, "ok": False, "action": action, "reason": str(e)}
    return {"target": target, "machineId": machine_id, "ok": False, "action": "start"}


class _PeerWakeHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _send_json(self, code: int, payload: Dict[str, Any]):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"ok": True, "workerId": WORKER_ID})
            return
        self._send_json(404, {"error": "not_found"})

    def do_POST(self):
        if self.path != "/peer-wake":
            self._send_json(404, {"error": "not_found"})
            return
        expected = (os.environ.get("INSTABOX_PEER_WAKE_SECRET") or INSTABOX_WORKER_SECRET or "").strip()
        auth = self.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else self.headers.get("x-instabox-secret", "").strip()
        if not expected or not token or not hmac.compare_digest(token, expected):
            self._send_json(401, {"error": "unauthorized"})
            return
        length = int(self.headers.get("Content-Length", "0") or 0)
        body = {}
        if length > 0:
            try:
                body = json.loads(self.rfile.read(min(length, 16384)).decode("utf-8"))
            except Exception:
                body = {}
        targets = body.get("targets") or ["box1"]
        if any(str(t).strip().lower() in ("box9", "instabox-box9") for t in targets):
            self._send_json(403, {"error": "box9_blocked"})
            return
        results = [_wake_target_machine(str(t)) for t in targets]
        log("PeerWake", f"Executed peer-wake for targets={targets}: {results}")
        self._send_json(200, {"ok": True, "peer": WORKER_ID, "results": results})


def start_peer_wake_server():
    try:
        server = http.server.ThreadingHTTPServer(("0.0.0.0", PEER_WAKE_PORT), _PeerWakeHandler)
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        log("PeerWake", f"Listening on :{PEER_WAKE_PORT}")
    except Exception as e:
        log("PeerWake", f"Peer-wake server failed to bind :{PEER_WAKE_PORT}: {e}")


def main():
    validate_environment_or_die()
    start_peer_wake_server()

    log("Startup", f"InstaBox node daemon initialized for worker '{WORKER_ID}'")
    log("Startup", f"Control plane: {CONTROL_PLANE_URL}")
    log("Startup", f"Workspace base: {WORKSPACE_BASE}")

    last_heartbeat = 0.0
    draining = False
    just_finished_job = False

    while not SHUTDOWN_REQUESTED:
        now = time.time()
        if now - last_heartbeat >= HEARTBEAT_INTERVAL_SECONDS:
            hb_resp = send_heartbeat(status="DRAINING" if draining else "HEALTHY")
            last_heartbeat = now
            if hb_resp:
                action = hb_resp.get("action")
                if action == "DRAIN":
                    if not draining:
                        log("Lifecycle", "Control plane requested DRAIN. Halting job claims.")
                        draining = True
                elif action == "POLL":
                    if draining:
                        log("Lifecycle", "Control plane cleared DRAIN. Resuming job claims.")
                        draining = False

        if not draining:
            job_claim = claim_job()
            if job_claim:
                execute_render_job(job_claim)
                just_finished_job = True
                time.sleep(ACTIVE_POLL_INTERVAL_SECONDS)
            else:
                if just_finished_job:
                    log("Poll", "Active job queue drained. Reverting to idle polling.")
                    just_finished_job = False
                time.sleep(IDLE_POLL_INTERVAL_SECONDS)
        else:
            time.sleep(IDLE_POLL_INTERVAL_SECONDS)

    log("Shutdown", "Shutdown requested. Sending final shutdown heartbeat.")
    send_heartbeat(status="DRAINING")
    log("Shutdown", "InstaBox daemon stopped.")


if __name__ == "__main__":
    main()
