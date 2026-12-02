# SF-SOAK-1000 Validation Checklist

## Pre-launch (after 200-job soak completes clean)
- [ ] 200/200 passed, 0 DLQ, 0 degraded_tts
- [ ] All 4 chaos drills recorded with real PIDs
- [ ] Wall time reconciled <=10%
- [ ] LUFS/dBTP/drift within bounds

## Launch 1000-job soak
```powershell
$env:SOAK_RUN_ID = "s1000a"
python scripts/soak/run_1000.py --jobs 1000 --concurrency 2
```

## Post-completion validation
```powershell
Get-Content .tmp\soak-real\results.jsonl |
  ForEach-Object { $_ | ConvertFrom-Json } |
  Group-Object passed, degraded_tts, tts_engine |
  Select-Object Count, Name
```

**Gate:** 1000/1000 passed, 0 DLQ, 0 degraded_tts, 1000 tts_engine=kokoro.

## Statistical confidence
n=1000 with 0 failures bounds yield at >=99.7% (95% CI, rule of three).
n=3000 needed for >=99.9%.

## Report compilation
Agent 1 owns the report. Verify:
- All 1000 unique job IDs present
- No duplicates (archive merge contamination check)
- Media measurements real (not fabricated)
- Chaos drills with real PIDs
