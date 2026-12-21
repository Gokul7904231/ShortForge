## Requirements

### Requirement: Derived Rebuildable Graph Ontology
`internal/graph/` MUST define all 23 canonical node types, 12 edge types, and separated metadata fields (`content_type`, `epistemic_state`, `lifecycle`, `verification`, temporal fields) behind a `GraphStore` interface. Leases, `fencing_epoch`, and `Treasurer` XP ledgers MUST remain strictly in SQL (`internal/store/`). `shortforge-worker` MUST NOT import `internal/graph`.

#### Scenario: Wipe and rebuild yields identical graph digest
- **GIVEN** a populated `GraphStore` compiled from `.okf/` documents and runtime events
- **WHEN** the store is wiped and rebuilt from the exact same inputs
- **THEN** the canonical SHA-256 node/edge digest matches bit-for-bit
