#!/usr/bin/env python3
"""Read-only inventory of TODO(bug/<id>) and FIXME(bug/<id>) references."""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Iterable

PATTERN = re.compile(
    r"\b(?P<marker>TODO|FIXME)\s*\(\s*bug/(?P<bug_id>[A-Za-z0-9][A-Za-z0-9._:-]*)\s*\)",
    re.IGNORECASE,
)
DEFAULT_EXCLUDED_DIRS = {
    ".git", ".hg", ".svn", "node_modules", "vendor", "dist", "build",
    "coverage", ".venv", "venv", "__pycache__", ".next", ".turbo",
    "target", "bower_components",
}


def git_candidate_files(root: Path) -> list[Path] | None:
    """Return Git-tracked plus non-ignored untracked files, or None outside Git."""
    try:
        result = subprocess.run(
            ["git", "-C", str(root), "ls-files", "-co", "--exclude-standard", "-z"],
            check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
    except (FileNotFoundError, subprocess.CalledProcessError):
        return None
    paths: list[Path] = []
    for raw in result.stdout.split(b"\0"):
        if not raw:
            continue
        # Git paths are bytes on POSIX; use filesystem decoding to preserve names.
        rel = Path(os.fsdecode(raw))
        paths.append(root / rel)
    return paths


def walk_candidate_files(root: Path, excluded_dirs: set[str]) -> Iterable[Path]:
    for current, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = [d for d in dirs if d not in excluded_dirs and not (Path(current) / d).is_symlink()]
        base = Path(current)
        for filename in files:
            path = base / filename
            if not path.is_symlink():
                yield path


def is_under_excluded_dir(path: Path, root: Path, excluded_dirs: set[str]) -> bool:
    try:
        parts = path.relative_to(root).parts[:-1]
    except ValueError:
        return True
    return any(part in excluded_dirs for part in parts)


def scan_file(path: Path, root: Path, max_bytes: int) -> list[dict]:
    try:
        if path.stat().st_size > max_bytes:
            return []
        raw = path.read_bytes()
        if b"\x00" in raw:
            return []
        content = raw.decode("utf-8", errors="replace")
    except (OSError, PermissionError):
        return []

    results: list[dict] = []
    relative = path.relative_to(root).as_posix()
    for line_number, line in enumerate(content.splitlines(), start=1):
        for match in PATTERN.finditer(line):
            results.append({
                "path": relative,
                "line": line_number,
                "marker": match.group("marker").upper(),
                "bug_id": match.group("bug_id"),
                "reference": match.group(0),
                "snippet": line.strip()[:500],
            })
    return results


def gather(root: Path, excluded_dirs: set[str], max_bytes: int) -> tuple[list[dict], str]:
    candidates = git_candidate_files(root)
    source = "git tracked + non-ignored untracked files" if candidates is not None else "filesystem walk (Git unavailable)"
    if candidates is None:
        candidates = list(walk_candidate_files(root, excluded_dirs))
    findings: list[dict] = []
    for path in candidates:
        if not path.is_file() or is_under_excluded_dir(path, root, excluded_dirs):
            continue
        findings.extend(scan_file(path, root, max_bytes))
    findings.sort(key=lambda item: (item["path"].casefold(), item["line"], item["marker"], item["bug_id"]))
    return findings, source


def markdown_report(root: Path, findings: list[dict], source: str) -> str:
    ids = sorted({item["bug_id"] for item in findings}, key=str.casefold)
    lines = [
        "# Bug-linked TODO/FIXME inventory", "",
        f"- Repository: `{root}`",
        f"- File discovery: {source}",
        f"- Matching occurrences: **{len(findings)}**",
        f"- Unique bug IDs: **{len(ids)}**", "",
        "> Inventory only. This scanner does not check tracker status, determine obsolescence, or modify files.", "",
    ]
    if not findings:
        lines.append("No matching references found.")
        return "\n".join(lines) + "\n"
    counts = Counter(item["marker"] for item in findings)
    lines.extend([f"- TODO occurrences: {counts.get('TODO', 0)}", f"- FIXME occurrences: {counts.get('FIXME', 0)}", ""])
    lines.extend(["| Location | Marker | Bug ID | Snippet |", "|---|---|---|---|"])
    for item in findings:
        snippet = item["snippet"].replace("|", "\\|").replace("`", "\\`")
        lines.append(
            f"| `{item['path']}:{item['line']}` | {item['marker']} | `{item['bug_id']}` | `{snippet}` |"
        )
    return "\n".join(lines) + "\n"


def write_output(path_text: str | None, content: str) -> None:
    if not path_text:
        return
    path = Path(path_text)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=".", help="Repository root (default: current directory)")
    parser.add_argument("--format", choices=("json", "markdown", "both"), default="both")
    parser.add_argument("--json-out", help="Write JSON report to this path")
    parser.add_argument("--markdown-out", help="Write Markdown report to this path")
    parser.add_argument("--max-bytes", type=int, default=2_000_000, help="Skip files larger than this (default: 2 MB)")
    parser.add_argument("--exclude-dir", action="append", default=[], help="Additional directory name to skip (repeatable)")
    args = parser.parse_args(argv)

    root = Path(args.root).expanduser().resolve()
    if not root.exists() or not root.is_dir():
        parser.error(f"root is not a directory: {root}")
    if args.max_bytes <= 0:
        parser.error("--max-bytes must be greater than zero")

    excluded = DEFAULT_EXCLUDED_DIRS | set(args.exclude_dir)
    findings, source = gather(root, excluded, args.max_bytes)
    payload = {
        "repository": str(root),
        "discovery": source,
        "pattern": r"TODO(bug/<id>) or FIXME(bug/<id>)",
        "occurrence_count": len(findings),
        "unique_bug_ids": sorted({item["bug_id"] for item in findings}, key=str.casefold),
        "findings": findings,
        "limitations": [
            "Pattern matching is lexical; inspect each location to distinguish comments from strings, docs, fixtures, or generated content.",
            "No issue tracker lookup or historical validation is performed.",
            "No source files are modified.",
        ],
    }
    md = markdown_report(root, findings, source)

    if args.format in ("json", "both"):
        json_text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
        if args.json_out:
            write_output(args.json_out, json_text)
        elif args.format == "json":
            sys.stdout.write(json_text)
    if args.format in ("markdown", "both"):
        if args.markdown_out:
            write_output(args.markdown_out, md)
        elif args.format == "markdown":
            sys.stdout.write(md)

    if args.format == "both" and not args.json_out and not args.markdown_out:
        sys.stdout.write(md)
        sys.stderr.write("JSON was not written; pass --json-out to save it.\n")
    elif args.format == "both" and (args.json_out or args.markdown_out):
        sys.stdout.write(f"Scanned {len(findings)} occurrence(s) across {len(payload['unique_bug_ids'])} unique bug ID(s).\n")
        if args.json_out:
            sys.stdout.write(f"JSON: {Path(args.json_out)}\n")
        if args.markdown_out:
            sys.stdout.write(f"Markdown: {Path(args.markdown_out)}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
