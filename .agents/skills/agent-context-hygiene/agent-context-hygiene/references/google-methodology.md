# Source grounding: Google's Agent Distraction article

**Source:** Sam Saccone and Madhuri Garikapati, “Agent Distraction,” Google Developers Blog, November 6, 2026.  
**URL:** https://developers.googleblog.com/agent-distraction/

This is an engineering blog article describing Google's observations and internal cleanup approach. It is not a downloadable product specification, public source-code release, or peer-reviewed paper. This skill independently implements the public method; it cannot reproduce Google's internal telemetry, code-search systems, issue tracker, or exact cleaner.

## Findings reported by Google

The article uses inline `TODO(bug/...)` and `FIXME(bug/...)` references as an observable proxy for distraction. It reports:

- 13% of file-reading sessions exposed an agent to such bug references.
- In 6% of encounters, the agent subsequently took an action targeting the referenced bug; 83% of those actions were unprompted.
- Among unprompted detours, the article reports 41% involved already-closed tickets (32% fixed/verified and 9% obsolete/won't-fix, with a further 2% duplicate/restricted) and more than half involved still-open tickets outside the developer's requested scope. The article's denominator descriptions distinguish these subgroups; do not combine them as if they were all the same population.
- The article reports unprompted detours were associated with 70% more steps, 77% more tokens, and 105% more wait time per session, after the controls described in the article.

These are Google's reported observational results, not performance guarantees for this skill or for another repository.

## Google's described remediation method

Google says it:

1. Scrubbed its codebases for bug references in TODO comments.
2. Identified references whose linked bugs were marked fixed or obsolete.
3. Did not treat ticket status as sufficient because TODOs can be “load-bearing” and preserve intent that is not obvious from status alone.
4. Inspected the history of the bug, the file, and codebase changes, sometimes across years.
5. Sent a deletion change for review only when the agent could confirm that both the TODO and its underlying intent were obsolete.

Google reports thousands of obsolete references removed over six months and more than 95% acceptance by human reviewers.

## Mapping to this skill

| Google's described concept | Skill implementation |
|---|---|
| TODO/FIXME bug references as objective signal | Read-only scanner for `TODO(bug/...)` and `FIXME(bug/...)` |
| Cross-reference bug status with user's prompt | Task Guard scope gate plus narrow ticket lookup |
| Avoid unprompted detours | Out-of-scope references are logged and ignored |
| Closed/fixed/obsolete status is not enough | Three-layer historical validation: bug, file, and code/change history |
| Determine whether TODO is load-bearing | Semantic review of the original intent and current code |
| Only confirmed obsolete references are removed | Strict evidence gate; uncertain comments are preserved |
| Send changes for review | Minimal local diff and evidence report; no silent commit/push |

## Fidelity boundary

The skill follows every methodological element explicitly described in the article. The article does not publish Google's internal code, prompts, issue APIs, model configuration, or full implementation details. Therefore, “100% identical to Google's internal tool” cannot be claimed. This package is a faithful implementation of the **publicly described concept and workflow**, with explicit safety controls for use in other repositories.
