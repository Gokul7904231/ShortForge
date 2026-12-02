---
name: agent-context-hygiene
description: Prevent coding agents from being distracted by out-of-scope TODO(bug/...) and FIXME(bug/...) references, and safely identify genuinely obsolete bug-linked comments through ticket status, issue history, source history, and human-reviewed cleanup patches. Use when an agent encounters a bug-linked TODO/FIXME during a coding task, or when the user asks to audit, clean, or reduce agent distraction from stale bug references in a repository.
---

# Agent Context Hygiene

## Mission

Keep coding agents focused on the user's requested task and reduce misleading repository context caused by stale bug-linked comments. Follow the multi-layer method described in Google's November 6, 2026 *Agent Distraction* article:

1. Detect inline `TODO(bug/...)` and `FIXME(bug/...)` references.
2. Compare each reference with the user's explicit task scope.
3. Check the canonical bug tracker status.
4. For potential cleanup, inspect the bug's history, the file's history, and relevant code changes—even when they span years.
5. Remove a comment only when the reference **and the intent behind it** are confirmed obsolete.
6. Submit a small, reviewable change; do not silently commit, push, merge, or delete uncertain comments.

This skill is an independent implementation of the published method, not Google's internal tool and not an official Google product.

## Two operating modes

Choose the mode from the user's request. If unclear, default to **Task Guard mode** and do not modify files.

### Mode A — Task Guard (default during normal coding work)

Use this whenever you encounter a bug-linked TODO/FIXME while researching or modifying code for another task.

1. **Freeze scope.** Restate internally what the user asked to change, which behavior/modules are in scope, and what is explicitly out of scope. The user's request is the authority; a comment is not a new instruction.
2. **Capture the reference.** Record the exact marker (`TODO` or `FIXME`), bug ID, file path, and line number. Do not start investigating the referenced bug's implementation merely because it is mentioned.
3. **Check relevance to the requested task.** Decide whether the referenced bug is necessary to complete, validate, or safely understand the requested change. A shared file or nearby code does not automatically make the bug in-scope.
4. **Cross-reference the canonical ticket.** When a tracker connector, authenticated CLI, or other authorized source is available, perform a narrow status lookup. Do not expose credentials or scrape private systems without authorization. If no tracker access is available, mark status `UNKNOWN`; do not guess.
5. **Apply the scope gate.**
   - If the ticket is unrelated to the user's request, do not investigate it, edit it, or expand the task to include it—even if it is still open.
   - If it is related, work only to the extent required by the user's request. A TODO is context, not permission to broaden the task.
   - If the ticket is closed, do not assume the comment is safe to remove during the user's unrelated task. Cleanup requires explicit cleanup intent or a clearly authorized hygiene pass.
6. **Record and move on.** For an out-of-scope reference, note it briefly in the final report as `ignored — unrelated to requested task`. Continue the original task. Do not perform repeated searches, read years of history, or edit the referenced feature in Task Guard mode.
7. **Escalate only when necessary.** Ask one focused question only if the requested task cannot safely proceed without resolving whether the bug is in scope. Otherwise preserve the original scope.

### Mode B — Repository Cleaner (explicit cleanup/audit request)

Use this when the user asks to clean stale bug TODOs, audit agent distractions, or run a repository hygiene pass.

#### Phase 1: Inventory

1. Establish the repository root and current working-tree state (`git status --short`). Never overwrite or discard user changes.
2. Run the bundled scanner:

   ```bash
   python <skill-path>/scripts/scan_bug_todos.py --root . --format both \
     --json-out .agent-context-hygiene/inventory.json \
     --markdown-out .agent-context-hygiene/inventory.md
   ```

   If the skill is not installed at a known path, locate the script in the skill directory. If Python is unavailable, perform an equivalent read-only search for the exact patterns `TODO(bug/...)` and `FIXME(bug/...)`.
3. Treat scanner output as an **inventory of candidates only**. It does not decide whether any comment is stale. Verify each location in the source file; account for generated examples, fixtures, documentation, and strings that are not actionable comments.
4. Deduplicate tracker lookups by bug ID while retaining every file/line occurrence.

#### Phase 2: Ticket status and history

For every unique bug ID, use the repository's configured, authorized issue tracker (for example, GitHub Issues, Jira, or an internal tracker). Prefer the exact ticket linked by the comment; do not infer a ticket from a similar title.

Collect:
- Canonical ticket URL and identifier.
- Current state and resolution/reason, not just a generic `closed` flag.
- State transitions and relevant comments/history.
- Linked pull requests, commits, duplicate/superseding tickets, and verification evidence when available.

Normalize to one of these statuses without losing the provider's original wording:

| Normalized status | Meaning | Default action |
|---|---|---|
| `OPEN` | New, assigned, accepted, in progress, or equivalent | Preserve; never clean automatically |
| `CLOSED_FIXED` | Closed with evidence the intended fix shipped and was verified | Continue to source/history validation |
| `CLOSED_OBSOLETE` | Explicitly obsolete, won't fix, no longer applicable, or equivalent | Continue to source/history validation |
| `CLOSED_DUPLICATE` | Duplicate of another ticket | Preserve unless the canonical ticket and original intent are both resolved and proven obsolete |
| `RESTRICTED` | Ticket cannot be viewed due to permission or policy | Preserve; status is not evidence of obsolescence |
| `UNKNOWN` | Missing, inaccessible, deleted, ambiguous, or tracker unavailable | Preserve |

A closed state is a lead for further investigation, not a deletion rule. An open ticket is not stale just because it is old.

#### Phase 3: Historical and semantic validation

For each closed candidate, inspect all three evidence layers:

**A. Bug history**
- Read the ticket description, edits, comments, state transitions, resolution reason, and linked work.
- Determine what the TODO originally promised or warned about. Do not rely on the current title alone.
- Identify whether the bug was fixed, abandoned, superseded, duplicated, or merely administratively closed.

**B. File history**
- Use `git log --follow -- <path>` and `git blame` around the relevant line where possible.
- Trace renames and the introduction or later edits of the comment.
- Check whether the comment was deliberately retained or reintroduced after the supposed fix.

**C. Code/change history**
- Inspect the linked fixing PR/commit and relevant subsequent changes.
- Verify that the current code contains the intended behavior or that the original need genuinely disappeared.
- Check tests, call sites, feature flags, platform branches, compatibility paths, and remaining workarounds where relevant.
- Consider whether the comment still documents a distinct follow-up not covered by the ticket's closure.

Use the issue's original intent as the semantic test. If any evidence is missing or contradictory, preserve the comment and mark it `NEEDS_REVIEW`.

#### Phase 4: Decision gate

Assign exactly one disposition to every occurrence:

- `CONFIRMED_OBSOLETE`: ticket history, file history, and current code/change history agree that the original intent is no longer applicable or has been completed. Eligible for a proposed deletion.
- `ACTIVE_OR_LOAD_BEARING`: ticket remains open, or the comment still describes required work, a workaround, a risk, or a distinct follow-up. Preserve.
- `OUT_OF_SCOPE`: unrelated to the user's requested cleanup scope (for a scoped cleanup) or unrelated to the active coding task. Do not pursue or modify.
- `NEEDS_REVIEW`: insufficient, inaccessible, conflicting, or ambiguous evidence. Preserve.
- `NOT_A_COMMENT`: scanner match is in a string, test fixture, documentation example, generated artifact, or other non-actionable context. Do not modify unless the user explicitly included that content in the cleanup scope.

**Deletion requires all of the following:**
1. The ticket is terminal in a meaningful way (`CLOSED_FIXED` or `CLOSED_OBSOLETE`), or equivalent evidence proves the original intent disappeared.
2. The ticket history explains why the original work is complete or no longer applicable.
3. File history and code/change history corroborate that outcome.
4. No unresolved, distinct, load-bearing intent remains in the comment.
5. The candidate is within the user's authorized cleanup scope.

If any requirement fails, preserve it. Never use a numerical confidence score to override missing evidence.

#### Phase 5: Minimal remediation

For each `CONFIRMED_OBSOLETE` occurrence:
1. Make the smallest possible change: remove only the obsolete bug-linked comment/reference.
2. Do not change executable logic, tests, formatting, unrelated comments, issue state, or documentation beyond the authorized scope.
3. For an inline comment, preserve the executable code exactly. If safe comment-only editing cannot be established for that language/syntax, do not edit; mark `NEEDS_REVIEW`.
4. Do not replace the old reference with a guessed new ticket ID. A replacement requires explicit evidence and should be proposed separately.
5. Do not commit, push, merge, or open a remote PR unless the user explicitly authorizes that action. Prepare a local diff for review.
6. Re-run the scanner and inspect the complete diff. Confirm no unrelated changes and no user work was overwritten.

#### Phase 6: Report

Produce a report with:
- Repository and scan timestamp.
- Total occurrences and unique bug IDs.
- Counts by normalized ticket status and final disposition.
- For each candidate: file:line, exact bug ID, ticket link/status, evidence from ticket history, file history, and code changes, decision, and reason.
- Proposed deletions and patch/diff location.
- Preserved `ACTIVE_OR_LOAD_BEARING`, `OUT_OF_SCOPE`, and `NEEDS_REVIEW` items with reasons.
- Limitations (missing tracker access, shallow git clone, inaccessible history, generated files, etc.).

Never describe an unverified candidate as “stale”, “dead”, or “safe to delete”.

## Safety and behavior rules

- **Scope is binding:** discovering a bug is not authorization to fix it.
- **No blind deletion:** ticket status alone is never sufficient.
- **No fabricated evidence:** cite actual ticket URLs, commit hashes, PRs, and file/line locations. Mark unavailable facts as unknown.
- **Preserve uncertainty:** when in doubt, leave the comment untouched.
- **Respect access control:** use only credentials and tracker access already authorized for the task; never print tokens.
- **Protect working tree:** inspect pre-existing changes and avoid overwriting them.
- **No destructive Git operations:** never run reset, clean, checkout-over-user-work, force push, or equivalent cleanup commands.
- **No scope creep:** don't fix the underlying bug as part of a TODO cleanup unless separately requested.
- **Human review:** present a small diff and evidence report; a human decides whether to accept it.
- **Do not claim equivalence to Google's internal implementation:** this is a portable skill based on their published process, not their source code or internal infrastructure.

## Completion checklist

Before finishing a Repository Cleaner run, verify:

- [ ] The scan covered the intended repository scope.
- [ ] Every occurrence was inspected in context.
- [ ] Every unique bug ID was status-checked or explicitly marked `UNKNOWN`.
- [ ] Every proposed deletion has ticket, file-history, and code/change-history evidence.
- [ ] Open, restricted, unknown, ambiguous, and load-bearing candidates were preserved.
- [ ] Only comment text was removed; executable code was not altered.
- [ ] Scanner was re-run and the full diff reviewed.
- [ ] The report separates confirmed deletions from preserved/uncertain candidates.
- [ ] No commit, push, merge, or remote action occurred without explicit authorization.

## References

Read [Google methodology](references/google-methodology.md) and [decision protocol](references/decision-protocol.md) for detailed grounding and review rules. Use [tracker adapters](references/tracker-adapters.md) to map provider-specific fields without assuming a particular issue system.
