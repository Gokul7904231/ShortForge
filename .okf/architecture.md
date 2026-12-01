# FactoryOS System Architecture Specification

> **Document Class**: Core System Architecture Specification  
> **Status**: AUTHORITATIVE & IMPLEMENTATION-GROUNDED  
> **Source of Truth**: `apps/web/factoryos/core/hierarchy/FloorRegistry.ts`  

---

## 1. Architectural Foundations

FactoryOS rejects naive procedural scripting in favor of an **industrial distributed manufacturing plant**. Autonomous short-form video generation requires strict adherence to four architectural boundaries:

1. **Decoupled Plane Separation**: The sovereign control hierarchy (authority and supervision) is strictly decoupled from the physical production pipeline (sequential media transformation).
2. **Single Canonical Topology**: All components, planners, state machines, and validators derive their floor definitions from a single authoritative source: `apps/web/factoryos/core/hierarchy/FloorRegistry.ts`.
3. **Schedule-First Production**: Autonomous production quantities, cadences, and niches are strictly derived from active schedule directives; no business quantity is hardcoded into the pipeline.
4. **Claim <= Evidence Verification**: Physical outcomes must be verified with cryptographic receipts and forensic checks before delivery.

---

## 2. Decoupled System Architecture

```
                    SOVEREIGN CONTROL PLANE
                    ┌────────────────────────────────────────────────────────┐
                    │ Level 0: Human Authority (Executive Operator)          │
                    │   │                                                    │
                    │   ▼                                                    │
                    │ Level 1: Overseer Supreme Control Plane (Mission Lead) │
                    │   │                                                    │
                    │   ▼                                                    │
                    │ Level 2: Regulators & Safety Governors                │
                    │   ├── Guardian Gate (Capability & Policy Lease)        │
                    │   ├── Slayer Engine (Monotonic Lease Revocation)       │
                    │   └── Healer Engine (Circuit Doctor & Bounded Repair)  │
                    └────────────────────────┬───────────────────────────────┘
                                             │
                                             ▼
                    AGENT RUNTIME HARNESS
                    ┌────────────────────────────────────────────────────────┐
                    │ Session Lifecycle, Execution Budgets, Checkpointing,   │
                    │ Distributed TraceContext, and Capability Grants        │
                    └────────────────────────┬───────────────────────────────┘
                                             │
                                             ▼
                    CANONICAL EIGHT-FLOOR PRODUCTION PIPELINE
                    ┌────────────────────────────────────────────────────────┐
                    │ Floor 00: Analyst & Research Ingestion                 │
                    │   │                                                    │
                    │   ▼                                                    │
                    │ Floor 01: Strategic Direction & Narrative Blueprint    │
                    │   │                                                    │
                    │   ▼                                                    │
                    │ Floor 02: Cognitive Scripting & Retention Architecture │
                    │   │                                                    │
                    │   ├───────────────────────────────┐                    │
                    │   ▼                               ▼                    │
                    │ Floor 03: Visual Assets      Floor 04: Voice Synthesis │
                    │   │                               │                    │
                    │   └───────────────┬───────────────┘                    │
                    │                   ▼                                    │
                    │ Floor 05: Timeline Composition (TimelineIR / EDL)      │
                    │   │                                                    │
                    │   ▼                                                    │
                    │ Floor 06: Video GPU Rendering Engine (ComputeRouter)   │
                    │   │                                                    │
                    │   ▼                                                    │
                    │ Floor 07: QA Gate & Social Compliance Verification     │
                    └────────────────────────────────────────────────────────┘
```

---

## 3. Floor Topology & Dependency Invariants

The pipeline DAG is strictly defined in `apps/web/factoryos/core/hierarchy/FloorRegistry.ts` and enacted by `apps/web/factoryos/core/overseer/TaskDAGPlanner.ts`:

| Floor ID | Number | Canonical Name | Category | Predecessors | Parallel Branching |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `floor00_analyst` | 0 | Analyst & Research Ingestion | `RESEARCH` | *None* | Root task |
| `floor01_strategy` | 1 | Strategic Direction & Research | `PLANNING` | `floor00_analyst` | Sequential |
| `floor02_scripting` | 2 | Cognitive Scripting & Structure | `CREATIVE` | `floor01_strategy` | Forks F03 & F04 |
| `floor03_asset_realization` | 3 | Visual Asset Realization & Blueprints | `MEDIA` | `floor02_scripting` | **Parallel** with F04 |
| `floor04_media_synthesis` | 4 | Media Synthesis & Provider Execution | `MEDIA` | `floor02_scripting` | **Parallel** with F03 |
| `floor05_timeline_composition` | 5 | Timeline Composition & Motion | `COMPOSITION` | `floor03_asset_realization`, `floor04_media_synthesis` | **Convergence point** |
| `floor06_rendering` | 6 | Video GPU Rendering Engine | `RENDER` | `floor05_timeline_composition` | Sequential |
| `floor07_compliance` | 7 | QA Gate & Social Compliance | `VERIFICATION` | `floor06_rendering` | Final Gate |

### Key Topology Invariants:
1. **F00 is Mandatory in Autonomous Mode**: Floor 00 provides schedule-derived candidate slates to Floor 01. It is never bypassed during scheduled operations.
2. **Floor 03 vs. Floor 04 Parallelism**: F03 (provider-neutral visual asset planning) and F04 (physical media synthesis/provider execution) run concurrently after F02 completes.
3. **Floor 05 Convergence**: Floor 05 cannot begin until **both** F03 and F04 have successfully produced verified artifacts.
4. **Guardian is Not Floor 07**: The Guardian is a sovereign Level 2 control agent exercising authority across all floors. Floor 07 is the physical QA/compliance verification floor.

---

## 4. Current Implementation vs. Target Architecture Matrix

| Subsystem | Component | Current Implementation State | Verified File Location | Target Architectural State |
| :--- | :--- | :---: | :--- | :--- |
| **Floor Registry** | Canonical Topology | **IMPLEMENTED** | `apps/web/factoryos/core/hierarchy/FloorRegistry.ts` | Single source of truth across runtime, DAG, and state service. |
| **Production DAG** | 8-Floor DAG Planner | **IMPLEMENTED** | `apps/web/factoryos/core/overseer/TaskDAGPlanner.ts` | Dynamic parallel fork/join execution with lease management. |
| **Scheduling** | Autonomous Scheduler | **IMPLEMENTED** | `apps/web/factoryos/core/production/AutonomousScheduler.ts` | ScheduleInstance $\rightarrow$ Mission $\rightarrow$ Overseer single scheduler path. |
| **Daily Slate** | Dynamic Research Slate Utility | **IMPLEMENTED / PARTIALLY_WIRED** | `apps/web/factoryos/core/research/DailySlateGenerator.ts` | Schedule-driven candidate filtering, passport lineage requirement, and explicit unmet capacity; direct F00 executor currently returns ResearchPassport + AnalystReport rather than emitting the slate itself. |
| **Research Boundary** | AgentReach & Reach | **IMPLEMENTED / BOUNDED** | `apps/web/factoryos/core/integrations/AgentReachAdapter.ts`, `ReachSubsystem.ts` | Real provider boundary with no synthetic sources; query path is still generic and Content-Engine research contracts are now passed into F00. |
| **Agent Runtime** | Execution Harness | **IMPLEMENTED** | `apps/web/factoryos/core/agent/AgentRuntime.ts` | Session checkpointing, budget bounds, capability gates, and TraceContext. |
| **Observability** | Distributed Tracing | **IMPLEMENTED** | `apps/web/factoryos/core/observability/TraceContext.ts` | Mission $\rightarrow$ Run $\rightarrow$ Agent $\rightarrow$ Skill $\rightarrow$ Tool $\rightarrow$ Artifact trace tree. |
| **KnowledgeOS** | Typed Memory Stores | **IMPLEMENTED** | `apps/web/factoryos/core/knowledge/KnowledgeOS.ts` | Domain-isolated typed stores (Source, Claim, Evidence, Topic, Channel). |
| **Model Routing** | Capability Router + Treasury economic admission | **IMPLEMENTED / MIGRATING** | `apps/web/factoryos/core/routing/CapabilityFirstRouter.ts` + `apps/web/ai/intelligent-router.ts` | Capability/quality/latency selection remains in routers; Treasury is the production economic admission and reservation boundary. |
| **Media Pipeline** | TimelineIR (EDL) | **IMPLEMENTED** | `apps/web/factoryos/core/timeline/TimelineIR.ts` | Word-level timestamp synchronization and canvas validation (1080x1920). |
| **Voice Synthesis** | Voice Fabric | **IMPLEMENTED** | `apps/web/factoryos/core/voice/VoiceFabric.ts` | Multi-engine synthesis (Gemini, ElevenLabs, Edge), forensic WAV verification. |
| **Compute Fabric** | Compute Router & CAS | **IMPLEMENTED** | `apps/web/factoryos/core/compute/router/ComputeRouter.ts` | Utility-based provider scoring, ephemeral compute management, worker fencing. |
| **F06 Render Fabric** | Canonical `RenderFabric` + ComputeRouter execution facade | **IMPLEMENTED / CONSOLIDATING** | `apps/web/factoryos/core/fabric/RenderFabric.ts` | Single Floor 06 rendering entry point; compiler planning stays here, physical execution is routed through `ComputeGateway → ComputeRouter`; legacy `core/rendering/RenderFabric.ts` is compatibility-only. |
| **Verification Gate** | Structured Findings | **IMPLEMENTED** | `apps/web/factoryos/core/verification/StructuredFindings.ts` | Archify-promoted canonical Finding model with actionable repair actions. |
| **Healing** | Bounded Repair Engine | **IMPLEMENTED** | `apps/web/factoryos/core/healers/BoundedRepairEngine.ts` | Iterative repair limited by budget; reverts to Last-Known-Good baseline. |
| **External Integrations** | Remote Worker Fleet | **PARTIALLY_IMPLEMENTED** | `apps/web/factoryos/core/fabric/adapters/` | Local and AMD adapters implemented; cloud spot worker daemon scaffolded. |
| **Trend Intelligence** | Live Social Scanner | **SCAFFOLDED** | `apps/web/factoryos/core/research/TrendResearchService.ts` | Browser DOM extraction implemented; live social platform APIs scaffolded. |


---

## 5. Content Engine Configuration Architecture

Content Engines are versioned production contracts. They own the legal creator-facing configuration surface for their content type; the dashboard renders that contract rather than hardcoding every engine's fields.

```text
Engine Manifest
      ↓
Configuration Schema
      ↓
Creator Intent
      ↓
ProductionSpecCompiler
      ↓
Immutable ProductionSpec + SHA-256 hash
      ↓
FactoryOS Mission Scope
      ↓
F00–F07 projections
```

The configuration surface is partitioned into content, creative, media, delivery, runtime, and lifecycle. System routing policy, provider secrets, worker permissions, leases, fencing, governance, and F07 authority remain outside creator configuration.

### Engine-to-research boundary

A Content Engine declares its information requirements. F00 converts those requirements into a research specification and AgentReach acquisition plan. AgentReach is an evidence-acquisition boundary, not a generic content-policy oracle.

### Current rollout

- IMPLEMENTED: declarative configuration schema, server-side compiler, hash-bound ProductionSpec, schema-driven engine UI, engine registry propagation, job/mission snapshot propagation.
- PARTIAL: Quiz Engine currently declares a first-class configuration/contract profile; engines without declarations receive compatibility schemas.
- MIGRATION: downstream floors/workers still need progressive migration from legacy flat configuration fields to typed ProductionSpec projections.

The ProductionSpec is a configuration-plane artifact and does not replace the canonical eight-floor topology or the floor-specific input/output contracts.


## Floor 00 Final Audit Boundary

The authoritative final F00 audit is maintained at:
` .okf/audits/floor00-final-audit.md`

That audit supersedes older baseline claims about F00 runtime ownership, optionality, Reach status codes, Daily Slate wiring, and ResearchPassport provenance semantics.


## 12. Floor 03 Current Planning Boundary — 2026-09-26

Floor 03 is a declarative visual-asset planning stage between trusted F02 scene semantics and downstream media realization.

Current canonical artifact:
- AssetPlanIR schema 1.4.0
- typed scene/asset nodes
- camera and coverage intent
- normalized safe text regions
- explicit continuity/reference strategy
- logical reference identity, version selection and traits
- typed conditioning with strength and bounded temporal application
- dependency edges plus dependency-node fingerprints
- transitive impact radius and bounded repair scope
- upstream PlanLineage and semantic fingerprints

Boundary invariants:
- F03 does not generate physical media.
- F03 does not select provider credentials or execute provider workflows.
- F03 does not replace TimelineIR as composition truth.
- F03 does not sign provenance or issue release authorization.
- F03 does not self-certify visual quality.
- F03 and F04 remain parallel.

Research governance:
- GitHub repositories are clean-room pattern evidence only.
- Dedicated mappings are stored under .okf/research/repo-mappings/.
- Promotion requires executable implementation, contract/test evidence, and compatibility with .okf authority.


## AMD distributed render evidence — 2026-09-26

The AMD persistent-worker path has a measured physical proof on an AMD Instinct MI300X VF with ROCm 10.0.0.

Evidence:
- worker health/readiness succeeded;
- authenticated capability discovery succeeded;
- a 1080x1920, 30fps, 2-second H.264 MP4 was physically rendered;
- worker SHA-256 and downloaded artifact SHA-256 matched;
- worker encoder was `libx264`.

Important limitation:
- the installed Mesa `radeonsi` VAAPI stack exposed H.264 decode (`VAEntrypointVLD`) but no H.264 encode entrypoint;
- therefore the worker is **not hardware-video-encoding qualified**;
- the capability model now exposes the declared encoder and a separate hardware-video-encode flag so GPU presence cannot be mistaken for hardware media encoding.

The remaining admission requirement is the canonical live F06 control-plane test and its CAS/F07 completion evidence.


## Floor 05 wave 2 temporal contract — 2026-09-27

F05 consumes F03's existing provider-neutral semantic signals and compiles them into TimelineIR/TimelineSpec.

The boundary is:

F02 semantic transition intent
→ F03 preserved visual requirement metadata
→ F05 deterministic CUT/CROSSFADE + frame alignment
→ F06 production render execution
→ F07 final verification

F05 reference rendering is evidence generation only; it does not acquire the F06 distributed render capability.


## Floor 06 physical-admission hardening — 2026-09-27

F06 remains the canonical production render boundary:

`F05 committed TimelineSpec/render identity → RenderFabric → ComputeGateway → ComputeRouter → qualified provider → physical artifact verifier → CAS → F07`

The new F06 evidence gate is provider-independent. A provider's completion receipt is not sufficient to establish F06 completion. The control plane recomputes SHA-256 and byte length and independently runs ffprobe plus FFmpeg decoder smoke before accepting a render artifact.

ComputeRouter also records a typed `RenderAdmissionRecord` and treats provider availability as a hard admission condition. Candidate ranking remains deterministic utility scheduling, not a calibrated performance oracle; telemetry and evidence are retained for later calibration work.

External systems including OpenCue, Temporal, Kueue and Ray remain pattern references only. No second scheduler/workflow authority is introduced.

F03 remains unchanged semantically in this wave. Its existing AssetPlanIR is sufficient for downstream identity and planning needs, so the F06 improvement deliberately avoids expanding the F03 contract without a demonstrated requirement.


## Canonical F04 reconciliation — 2026-09-27

The executable F04 boundary is Media Synthesis & Provider Execution. It physically realizes trusted visual/audio requirements, records provider execution and rights metadata, validates physical artifacts, and emits a verified handoff to F05. The floor remains subordinate to Guardian authorization and does not own final release truth.

Topology remains F02 -> (F03 || F04) -> F05.


## F04 canonical role — 2026-09-27

The executable and Ascalon-canonical definition of F04 is **Media Synthesis & Provider Execution** (`MEDIA`). F04 physically realizes trusted media requirements, including visual assets plus voice/narration and background audio, with provider selection, physical validation, rights/provenance registration and crash-safe persistence.

Historical voice-only descriptions are retained only as audit history and must not be used for current training trajectories.


## F06 API provider control plane — 2026-10-01

The API-provider phase is a control-plane boundary and is intentionally separate from the worker execution plane.

Canonical API-provider flow:

`ComputeRouter placement intent → ProviderApiRegistry → normalized ComputeOffer → Treasury economic admission → ProviderControlAdapter → provider API → ProviderApiOperationJournal → reconciliation → provisioned resource`

The API fabric now has explicit adapters for:
- Vast.ai REST v0;
- RunPod REST v2;
- Daytona current sandbox API;
- Paperspace REST v1;
- Modal JavaScript SDK.

The provider layer distinguishes **provider**, **offer**, **resource**, and **operation**. Dynamic marketplace offers are not treated as static provider capabilities.

Mutation safety:
- non-idempotent API mutations are not automatically retried after an ambiguous network outcome;
- deterministic idempotency keys are journaled;
- ambiguous provisioning becomes `UNKNOWN` and requires reconciliation before a new create;
- lifecycle state is durable in SQLite WAL storage;
- provider-specific rate/error semantics are normalized at the transport boundary.

Render proof is classified honestly:
- Vast.ai: API can attach a render command to instance startup, but this API-only phase does not claim physical artifact verification;
- RunPod v2: API can supply a render command as Pod container args, but this phase does not claim physical artifact verification;
- Paperspace: API can attach a one-time startup script to machine creation, but this phase does not claim physical artifact verification;
- Daytona: documented API execution surface can run the render command and return remote SHA/size/media-probe evidence;
- Modal: documented JS SDK Sandbox entrypoint/exec/filesystem surfaces can run and inspect the render command output.

A provider is not admitted as a production render worker merely because its resource-creation API returns HTTP 2xx. Physical F06 acceptance remains downstream and independent.


## F06 API-provider render-evidence classification — 2026-10-01

The API provider fabric distinguishes provider-side render evidence from F06 independent artifact acceptance.

- Vast.ai and RunPod v2: provider logs can expose a self-verifying marker containing artifact size, SHA-256 and ffprobe metadata. This is sufficient to establish that the provider-side command created the requested render artifact, but F06 must later download the artifact and recompute the digest independently.
- Daytona and Modal: their API execution surfaces can run the render command and return equivalent provider-side evidence directly.
- Paperspace: machine creation and startup-script launch are implemented; this API-only adapter does not claim physical render proof because a portable machine output/log inspection path has not been established.

The live verification workflow remains manual-only and credentials/capacity dependent. No current repository evidence should mark a provider as live-verified until the real probe passes.

## Notebook & Interactive Compute Fabric — 2026-10-01

The notebook plane is a distinct execution substrate and is not part of the production worker fleet by default.

Canonical providers:
- Kaggle Kernel
- Google Colab Runtime
- Paperspace machine-backed notebook
- Lightning Studio
- Hugging Face ZeroGPU Space function

The notebook fabric exposes capability and payment-evidence metadata, durable operation journaling, provider-specific lifecycle adapters, and a separate validation workflow.

Boundary invariant:
Notebook registration does not grant F06 worker authority. Production-worker promotion requires independent worker bootstrap, heartbeat/lease/fencing, artifact upload, independent digest verification, and F07 acceptance.

Hugging Face ZeroGPU is modeled as shared Gradio function execution rather than a notebook VM. Google Colab control is limited to its documented beta runtime API surface. Paperspace uses the current v1 machine API rather than retired legacy notebook endpoints.

No-card information is represented conservatively:
NO_CARD_STATED is reserved for provider documentation that explicitly supports the claim; NO_CARD_NOT_ESTABLISHED means the repository has not established the absence of a payment requirement.
