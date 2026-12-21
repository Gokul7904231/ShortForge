## Requirements

### Requirement: Non-Blocking Advisory Shadow AI DecisionLedger
`internal/shadow/` MUST record shadow routing/scoring proposals alongside deterministic outcomes to compute `shadowRoutingDisagreementRate`, and MUST NOT override deterministic F00–F07 gates, Slayer containment, or fencing tokens.

#### Scenario: Disagreement is measured without overriding deterministic outcome
- **GIVEN** a deterministic decision `ALLOW` and a shadow proposal `DENY`
- **WHEN** recorded in `DecisionLedger`
- **THEN** the effective outcome remains `ALLOW` and disagreement rate increments
