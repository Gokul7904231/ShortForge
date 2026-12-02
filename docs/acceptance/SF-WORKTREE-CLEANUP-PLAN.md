# SF-WORKTREE-CLEANUP-PLAN

## Safe to prune (after soak completes)
- 4 detached-HEAD worktrees (all commits reachable on origin)
- 6 OneDrive-path worktrees (stale rollback risk, no unique work)
- 1 prunable worktree (`agent3-coord`)

## Command
```powershell
cd C:\dev\ShortForge
git worktree prune
git worktree list --porcelain | Select-String "prunable"
# For each prunable / stale worktree:
git worktree remove <path> --force
```

## Do NOT prune until:
- 200-job soak completes
- 1000-job soak completes
- All branches pushed (T7 done)
