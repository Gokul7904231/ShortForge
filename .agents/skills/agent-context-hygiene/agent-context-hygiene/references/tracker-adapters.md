# Issue-tracker adapter guidance

The published method depends on a bug tracker as the canonical status/history source. This skill is provider-neutral: use the tracker already authorized for the repository. Do not assume that a `closed` field means “fixed.”

## GitHub Issues / GitHub Enterprise

Use the GitHub connector or authenticated `gh` CLI only when authorized. Retrieve the exact issue by repository and issue number. Record state, state reason (if available), labels, comments/timeline, linked pull requests, merged commits, and duplicate/superseding issue references. For private repositories, respect existing permissions. If issue visibility is restricted, normalize to `RESTRICTED`.

Possible read-only commands (adapt repository and number; do not expose tokens):

```bash
gh issue view <number> --repo <owner>/<repo> --json number,title,state,stateReason,labels,comments,assignees,url
```

Then inspect linked PRs/commits and their merge status. The CLI output is not a substitute for reading the issue's intent and history.

## Jira

Use the authorized Jira connector/API. Retrieve the exact issue key and collect status, resolution, resolution date, changelog, comments, linked issues, and development links (PRs/commits) when available. Map statuses to the normalized values in `SKILL.md`, retaining original Jira status and resolution in the report.

## Internal or other trackers

Use the approved connector or API for the exact canonical ID. Collect at minimum the current workflow state, resolution reason, transition history, discussion, and links to shipped changes. If the system cannot provide the history needed for validation, preserve the comment as `NEEDS_REVIEW`.

## No tracker access

Do not guess based on the ID shape, commit message, comment age, or a public search result. Record `UNKNOWN`, preserve the TODO, and report the access limitation. The scanner intentionally works without tracker credentials; the decision engine does not.
