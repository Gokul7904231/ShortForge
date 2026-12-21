## Requirements

### Requirement: Five Role-Specific Multi-Hop Traversals Under 15ms p95
`internal/graph/` MUST implement `Slayer` blast radius, `ReMaker` surgical repair, `Healer` systemic pattern detection (`>=3` recurring failures), `Advisor` evidence-backed ranking, and `Auditor` immutable 8-hop lineage, executing in `<15ms` p95 on a 50k-edge synthetic graph.

#### Scenario: 50k-edge synthetic graph traversals meet latency SLA
- **GIVEN** a synthetic graph with at least `50,000` edges
- **WHEN** all 5 role traversals are executed repeatedly
- **THEN** each returns the expected subgraph with p95 latency `<15ms`
