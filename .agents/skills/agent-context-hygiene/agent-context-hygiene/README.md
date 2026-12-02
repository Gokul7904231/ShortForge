# Agent Context Hygiene — Skill

A portable coding-agent skill based on the methodology described in Google's November 6, 2026 engineering article, [Agent Distraction](https://developers.googleblog.com/agent-distraction/).

It reproduces the published concept in two modes:

- **Task Guard:** while working on an unrelated task, detect bug-linked TODO/FIXME references, compare them to the user's request, perform a narrow ticket-status cross-check, and prevent unprompted side quests.
- **Repository Cleaner:** inventory bug-linked references, check ticket status/history, inspect file history and code changes, and propose removal only when the original intent is demonstrably obsolete.

This is an independent, portable implementation of the article's method. It is not Google's internal TODO Cleaner, does not contain Google's source code, and is not endorsed by Google.

## Contents

```text
agent-context-hygiene/
├── SKILL.md
├── README.md
├── scripts/
│   └── scan_bug_todos.py
├── references/
│   ├── google-methodology.md
│   ├── decision-protocol.md
│   └── tracker-adapters.md
├── examples/
│   └── cleanup-report-template.md
└── tests/
    └── test_scan_bug_todos.py
```

## Quick start

### 1. Scan a repository (read-only)

From the skill directory:

```bash
python scripts/scan_bug_todos.py --root /path/to/repository --format both \
  --json-out /path/to/repository/.agent-context-hygiene/inventory.json \
  --markdown-out /path/to/repository/.agent-context-hygiene/inventory.md
```

The scanner finds `TODO(bug/...)` and `FIXME(bug/...)` occurrences in text files. It does **not** decide whether an item is obsolete and does **not** edit source files.

### 2. Give the skill to your coding agent

Install the complete `agent-context-hygiene` directory in the agent's supported skill location and keep the directory name unchanged. The package uses the common `SKILL.md` format with YAML frontmatter. Agent-specific discovery paths and activation behavior differ; use the relevant host's current skill documentation when installing.

For an agent that supports manual skill invocation, invoke `agent-context-hygiene` before a repository cleanup or when an out-of-scope bug-linked TODO is encountered.

### 3. Connect issue tracking

The skill does not assume that every repository uses GitHub. Configure the agent to use an authorized GitHub, Jira, or internal tracker connector/CLI. If the tracker cannot be accessed, the correct state is `UNKNOWN` and the comment must be preserved.

### 4. Human review

The agent may prepare a local diff for confirmed-obsolete comments. It must not commit, push, merge, or create remote changes without explicit authorization.

## Scope of the bundled scanner

- Detects only the article's core patterns: `TODO(bug/<id>)` and `FIXME(bug/<id>)`.
- Scans Git-tracked and non-ignored untracked files when run inside a Git repository; falls back to a filesystem walk outside Git.
- Skips common generated/dependency directories and binary/oversized files.
- Reports path, line, marker, bug ID, and source snippet.
- Is read-only.

Use `--help` for options. See `references/decision-protocol.md` for the required evidence gate.

## Validation

Run:

```bash
python -m unittest discover -s tests -v
```
