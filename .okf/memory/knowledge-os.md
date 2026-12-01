# Memory: KnowledgeOS Architecture & Domain-Isolated Stores

> **Status**: OPERATIONAL / CANONICAL  
> **Source Location**: `apps/web/factoryos/core/knowledge/KnowledgeOSContracts.ts` & `apps/web/factoryos/core/knowledge/KnowledgeOS.ts`

---

## 1. Architectural Philosophy: Domain-Isolated Knowledge Stores

A critical vulnerability in general-purpose LLM memory systems is "semantic bleeding": when factual claims, creative narrative scripts, channel performance metrics, and compliance policies are dumped into a single unsegregated vector database, agents frequently retrieve narrative brainstorming fragments and treat them as verified factual truths.

To eliminate cross-contamination, FactoryOS implements **KnowledgeOS**—a clean-room, domain-isolated enterprise knowledge architecture. Knowledge is partitioned into six orthogonal, strongly-typed **Knowledge Domains**:
1. **Source**: Ingested raw media documents, research URLs, and author publications.
2. **Claim**: Discrete factual assertions extracted from sources.
3. **Evidence**: Cryptographically verified receipts, quotes, and research passports supporting claims.
4. **Topic**: Evergreen topic clusters, audience saturation metrics, and competitive white spaces.
5. **Channel**: Platform guidelines, voice personas, forbidden words, and cadence preferences.
6. **Performance**: Real viewer retention stats, CTR metrics, and benchmark evaluation scores.

```
┌────────────────────────────────────────────────────────┐
│                      KnowledgeOS                       │
└───────────────────────────┬────────────────────────────┘
                            │ Domain Partitioning
                            ▼
┌─────────────┬─────────────┬─────────────┬─────────────┬─────────────┬─────────────┐
│   Source    │    Claim    │  Evidence   │    Topic    │   Channel   │ Performance │
│ Raw URLs,   │ Assertions, │ Passports,  │ Clusters,   │ Guidelines, │ Retention,  │
│ Documents,  │ Facts,      │ Receipts,   │ Saturation, │ Personas,   │ CTR,        │
│ Transcripts │ Hypotheses  │ Citations   │ Trends      │ Rules       │ Watch Time  │
└─────────────┴─────────────┴─────────────┴─────────────┴─────────────┴─────────────┘
                            ▲
                            │ Verified Promotion Gate
┌───────────────────────────┴────────────────────────────┐
│                    Candidate Intake                    │
│   (Unverified Claims, Hypotheses, Working Memory)      │
└────────────────────────────────────────────────────────┘
```

---

## 2. CURRENT vs TARGET Architecture Status

| Architectural Dimension | CURRENT Implementation | TARGET Implementation |
|:------------------------|:-----------------------|:----------------------|
| **Domain Partitioning** | 6 strongly typed domains declared in `KnowledgeOSContracts.ts` | Multi-tenant isolated storage engines per domain with tenant encryption keys |
| **Promotion Gate** | Explicit validation function rejecting unverified claims | Automated multi-source cross-verification engine with citation triangulation |
| **Typed Retrieval** | Domain-targeted query routing (`queryByDomain()`) | Hybrid sparse-dense vector search with reciprocal rank fusion per domain |
| **Memory Eviction** | TTL and importance scoring per stored knowledge card | Automatic decay of transient trends while preserving evergreen historical facts |
| **Audit Logging** | In-memory append-only log with author and timestamp metadata | Blockchain or tamper-evident Merkle tree receipt verification for compliance |

---

## 3. Core Knowledge Contracts

Defined in `KnowledgeOSContracts.ts`:

```typescript
export type KnowledgeDomain = 
  | 'SOURCE'
  | 'CLAIM'
  | 'EVIDENCE'
  | 'TOPIC'
  | 'CHANNEL'
  | 'PERFORMANCE';

export interface KnowledgeItem<TData = unknown> {
  readonly id: string;
  readonly domain: KnowledgeDomain;
  readonly title: string;
  readonly data: TData;
  readonly tags: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly verified: boolean;
  readonly sourceReferenceId?: string;
  readonly metadata?: Record<string, unknown>;
}

export interface KnowledgeOSStore {
  addItem<T>(domain: KnowledgeDomain, item: Omit<KnowledgeItem<T>, 'id' | 'createdAt' | 'updatedAt'>): Promise<KnowledgeItem<T>>;
  getItem<T>(id: string): Promise<KnowledgeItem<T> | null>;
  queryByDomain<T>(domain: KnowledgeDomain, filter?: (item: KnowledgeItem<T>) => boolean): Promise<readonly KnowledgeItem<T>[]>;
  promoteToVerified(id: string, evidenceReceiptId: string): Promise<boolean>;
}
```

---

## 4. The Promotion Gate Invariant

To preserve the absolute purity of the long-term knowledge base:
1. **Unverified by Default**: Any item ingested from external web scraping, social media analysis, or LLM generation is stored with `verified: false`.
2. **Promotion Gate**: An item can only transition to `verified: true` if an authoritative verification agent or human auditor attaches a valid, cryptographic `evidenceReceiptId`.
3. **Downstream Invariant**: Floor 02 Scripting agents query the `CLAIM` domain with `verified: true` exclusively when writing educational and documentary scripts. Unverified claims cannot be used without explicit disclaimer tagging.


## Live Memory Fabric Integration — 2026-09-26

The previously documented target of automatic runtime-to-knowledge synchronization is now implemented as a bounded integration layer.

FactoryOS runtime events and MongoDB operational changes enter MemoryFabricBridge, which uses an idempotent MongoDB ledger and filesystem-backed knowledge vault materialization. The bridge does not replace KnowledgeOS or the operational memory repository.

The promotion boundary remains explicit:

    observation -> candidate -> verified -> promoted -> active

Unverified events remain outside the active agent/Ascalon projection. Temporal fields, provenance hashes, deterministic quality states, conflict groups and supersession provide the minimum controls for long-lived cognitive memory.

The Ascalon projection is generated automatically but remains an admission projection only. training_eligible is never inferred from a successful runtime event.


## 2026-09-29 Memory Fabric Research Upgrade

Adopt the following lifecycle vocabulary from modern agent-memory systems without introducing a second persistence authority:

```text
retain -> evidence-bearing experience
consolidate -> durable observation
recall -> bounded retrieval
reflect -> deeper synthesis / mental-model refresh
```

ShortForge invariant:

```text
raw observation
   -> candidate observation
   -> evidence-backed consolidation
   -> verified durable memory
   -> scoped projection
```

A memory artifact can become more useful without becoming more authoritative. Provenance, contradiction history and verification state remain attached throughout the lifecycle.

Efficiency rule: prefer `event -> affected scope -> dirty mark -> bounded consolidation -> rate-limited refresh` rather than a full reflection rebuild after every write. Failed refreshes must enter bounded retry/backoff.

Compatibility rule: Hindsight is treated as research/reference architecture, not as a required ShortForge persistence layer. Any future adapter must terminate at the existing MemoryWriter, verification and projection boundaries.


## 2026-09-29 Native Hindsight + Unlazy Integration

ShortForge now contains a native learned-memory semantics layer rather than a second memory service.

Runtime API:

`retain -> consolidate -> recall -> reflect`

Implemented components include:

- `MemoryRetentionNormalizer` for source/evidence-preserving fact normalization;
- `MemoryObservationConsolidator` for evidence-backed evolution, contradiction history and near-duplicate reconciliation;
- `MemoryConsolidationStrategyRouter` for tag-scoped missions and budget policy with first-match precedence;
- `MemoryRetrievalEngine` for semantic-adapter / lexical / graph / temporal retrieval with RRF and bounded budgets;
- `MemoryMentalModelManager` for dirty-state, refresh throttling and full/delta refresh;
- `MemoryProvenanceGuard` for scope/evidence/freshness/authority protection;
- `MemoryCompletionLedger` for definition-bound proof, re-verification and explicit handoff;
- `MemoryLifecycleService` as the composed retain/consolidate/recall/reflect surface.

Unlazy semantics are deliberately absorbed as proof discipline, not as an executable runtime dependency. Hindsight semantics are deliberately absorbed as memory behavior, not as an additional database.

Permanent boundary: `LEARNING != PROOF`.


## 2026-09-29 Convergence Wave

Memory Fabric is now the canonical learned-memory substrate for trusted cognition on the feature branch.

Canonical runtime sharing:

```text
AutonomousFactoryController
        |
        +--> IntelligenceGateway
        |        |
        |        +--> KnowledgeStore
        |        +--> MemoryWriter
        |        +--> MemoryLifecycleService
        |
        +--> MemoryFabricBridge
        |        |
        |        +--> shared MemoryLifecycleService
        |
        +--> Overseer / CognitiveRuntime
                 |
                 +--> shared MemoryLifecycleService
```

Security invariant:

```text
trusted recall without MemoryAccessContext
    -> DENY
```

A derived-index layer now caches lexical postings, entity postings and typed graph adjacency from the canonical KnowledgeStore. These structures are disposable/rebuildable retrieval indexes and are not an additional memory authority.

Persistence invariant:

```text
Memory Fabric fields written by OKFParser
    -> survive KnowledgeStore reload
    -> preserve scope/entity/relation/verification metadata
```

Research/implementation status remains validation-pending; a clean branch state is not the same as a production certification.
