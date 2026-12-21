## Requirements

### Requirement: Preserve v1 and Enforce v2 Quiz Stage Invariants
`quiz.universal.glass.v1` MUST remain untouched. `quiz.universal.cinematic.v2` MUST enforce a singleton `sf.quiz.question_glass_card`, exclusive `countdown_ring_5s` starting strictly after Option D audio finishes for exactly `5000ms`, `explanation_drawer`, `hook.kinetic_stack`, `outro.scoreboard_cta`, `brand.watermark_lock`, and `6` distinct topic-verified B2 backgrounds with WCAG `>= 7:1` contrast scrim.

#### Scenario: Duplicate stage and question card placement is rejected
- **GIVEN** a template manifest containing both `sf.quiz.persistent_glass_stage` and `sf.quiz.question_glass_card`
- **WHEN** validated by `packages/factoryos-render/.../components/registry.py` or `ShortForgeComponentRegistry.ts`
- **THEN** validation fails closed and refuses to dispatch to F06

#### Scenario: Countdown starts strictly after Option D finishes
- **GIVEN** a `NarrationTimingLedger` where Question `i` Option D ends at `optionDEndMs`
- **WHEN** `TemporalCompiler` compiles Question `i`
- **THEN** `countdown_ring_5s` runs from `optionDEndMs` to `optionDEndMs + 5000ms`
- **AND** answer reveal does not occur before `optionDEndMs + 5000ms`

#### Scenario: Missing physical Floor 03 media blocks dispatch
- **GIVEN** a Floor 03 handoff where `physicalMediaProduced === false`
- **WHEN** `OverseerControlPlane` evaluates advancing from F03 to F05/F06
- **THEN** progression is rejected and no blank-card fallback is rendered
