# Antigravity Skills Governance Preflight (Global Rule)

Authoritative Skills Governance Contract: `C:\Users\ASUS\.gemini\skills-governance\POLICY.md`
Machine-Readable Registry: `C:\Users\ASUS\.gemini\skills-governance\registry\skill-registry.yaml`

## Mandatory Preflight for Coding Agents

Before performing non-trivial coding, refactoring, or infrastructure actions:

1. **Task Scope & Blast Radius**:
   - For trivial edits (typos, formatting, single obvious bugs): **Select 0 skills**. Zero preamble.
   - For standard workflows: Select **at most 1 primary skill** that directly implements the needed procedure. Add a secondary skill ONLY if it contributes a distinct necessary workflow.
2. **Mandatory Gates (`REQUIRED_ON_MATCH`)**:
   - Modifying dependencies? Invoke `scan_dependencies`.
   - Modifying FactoryOS missions/kernel? Invoke `factoryos-verify` and `factoryos-test`.
   - GitHub API/remote operations? Invoke `permissioned-github`.
3. **Restricted Actions (`MANUAL_ONLY`)**:
   - Production deployments (`wrangler deploy`, release publishing) MUST STOP and request explicit human confirmation.
   - Destructive batch deletions or network migrations MUST STOP and request explicit human confirmation.
4. **Progressive Disclosure**:
   - Read ONLY the selected `SKILL.md` and only the specific `references/` files needed for the active step.
