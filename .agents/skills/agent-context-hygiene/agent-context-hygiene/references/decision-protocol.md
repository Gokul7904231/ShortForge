# Decision protocol: when is a bug-linked TODO truly obsolete?

## Evidence record

Create one record per comment occurrence. A bug ID may have multiple occurrences in different files; assess each occurrence's meaning independently.

| Field | Required content |
|---|---|
| Occurrence | `path:line`, marker, exact snippet |
| Tracker | Provider, canonical ID, URL, current state and resolution |
| Ticket intent | What the comment originally asked for or warned about |
| Ticket history | State transitions, comments, fix/abandon rationale, linked PRs/commits |
| File history | Introduction/edit history, blame, rename history, later reintroduction |
| Code history | Fix implementation, tests, follow-up changes, present-day behavior |
| Scope | Why the occurrence is within the user-authorized cleanup scope |
| Decision | One of the five dispositions in `SKILL.md` |
| Rationale | Evidence-backed reason; link commit/PR and file lines |

## Three-layer test

### 1. Ticket history

A closed status can be administrative. Read the resolution reason and sequence of events. A `fixed` resolution should point to shipped work or verification; an `obsolete`/`won't fix` resolution should explain why the original need disappeared. A duplicate should be traced to its canonical issue. A restricted issue is not evidence of obsolescence.

### 2. File history

Use Git history to establish why the comment was added, whether its wording changed, and whether later authors intentionally retained it. A comment introduced after a purported fix is a warning sign. Renames and backports can make a shallow inspection misleading.

### 3. Current code and change history

Inspect the linked implementation and current code. Confirm that the behavior is present, or that the original product/platform/architecture need no longer exists. Check conditional paths, tests, workarounds, compatibility code, and follow-up work. Do not mistake “the ticket was closed” for “the code no longer needs this note.”

## Conservative outcomes

**Delete candidate:** all three layers agree and there is no separate outstanding intent.

**Preserve:** ticket open; ticket unknown/restricted; comment describes a workaround or distinct follow-up; fix not present; evidence conflict; source location is ambiguous; or cleanup scope does not include the occurrence.

**Needs human review:** likely obsolete but a link, history record, test, platform branch, or semantic dependency cannot be verified.

## Patch discipline

- Remove only the comment/reference, not code behavior.
- For inline comments, prove that the executable text is byte-for-byte unchanged.
- If parsing the language's comment syntax is uncertain, do not edit automatically.
- Keep the patch small and separately reviewable.
- Re-scan and compare the complete diff to the initial working-tree state.
