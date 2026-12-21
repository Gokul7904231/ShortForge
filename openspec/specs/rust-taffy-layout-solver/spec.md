## Requirements

### Requirement: Compile-Time Layout Proof Before Rendering
`crates/sf-compositor/` MUST validate exact `1080x1920` bounding boxes for all 8 Exclusive ShortForge Components before rendering pixel #1, failing closed on overlaps, duplicate `question_glass_card` singletons, or viewport overflow.

#### Scenario: Duplicate singleton card or overlap fails closed
- **GIVEN** a scene manifest containing two `sf.quiz.question_glass_card` components or overlapping protected boxes
- **WHEN** `solve_layout()` executes
- **THEN** it returns an error before invoking FFmpeg
