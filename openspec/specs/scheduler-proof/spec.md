## Requirements

### Requirement: Scheduler Cron Trigger Contract and Unmocked Wave 0 Proof
Existing `main` (`5babbcda`) scheduler fixes MUST be preserved unless Verify Gate T0.1 finds a regression. An external systemd timer contract (`shortforge-scheduler.timer` on `box1`, every `60s`) triggers `http://127.0.0.1:3000/api/cron/scheduler` using `CRON_SECRET`, without modifying `apps/web/vercel.json`.

#### Scenario: Unauthorized cron call fails closed
- **GIVEN** a request to `GET /api/cron/scheduler` without a valid `Authorization: Bearer <CRON_SECRET>` header or `key=` parameter
- **WHEN** the route validates auth
- **THEN** it returns `401` and claims `0` schedules

#### Scenario: Wave 0 physical proof artifacts are complete
- **GIVEN** 2 unmocked 6-question Quiz Shorts (Geography + Science) and 1 Scheduler-triggered run complete
- **WHEN** Wave 0 closes
- **THEN** `docs/verification/w0-audio-clock-f07-proof.md` records F07 `PASS`, 1 fps contact sheets, 5 full-res keyframes, FFprobe JSON, audio silence report, `NarrationTimingLedger` JSON, post-restart SHA-256 match, and baseline wall-clock latency
