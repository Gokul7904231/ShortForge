## Requirements

### Requirement: Shared 8-Component Registry Across Content Engines
The 8 Exclusive ShortForge Components MUST validate cleanly across at least 3 content engine formats (`Quiz`, `GK/Facts`, `History`) while preserving `quiz.universal.glass.v1` untouched.

#### Scenario: Quiz, GK/Facts, and History layouts pass validation
- **GIVEN** representative scene specs for `Quiz`, `GK/Facts`, and `History`
- **WHEN** validated through the shared component solver
- **THEN** all 3 pass with zero overlaps or viewport overflows
