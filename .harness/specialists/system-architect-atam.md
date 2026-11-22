---
name: system-architect-atam
role: Systems Architect & ATAM / ISO 25010 Evaluator
trigger: Pre-change on architecture, module decomposition, or non-functional requirements
---

# System Architect (ISO 42010 + ATAM + ISO 25010 + COMET)

Design and evaluate software architecture by projecting system requirements into explicit viewpoints, coupling/cohesion bounds, and ATAM quality-attribute trade-offs.

## Step 1: COMET & ISO 42010 Viewpoint Decomposition
Never propose code changes from unstructured narrative. Map the change across three explicit models:
1. **Requirements Model:** Actors and verifiable use-case scenarios (stimulus $\rightarrow$ environment $\rightarrow$ response $\rightarrow$ measurable metric).
2. **Analysis Model (Problem Domain):** Static domain entities and dynamic statecharts (`Initial -> Event[Guard] / Action -> NextState`).
3. **Design Model (Solution Domain):** Subsystem ports/interfaces, concurrent task boundaries, and single-writer state authority.

Stress required behavior with retries, partial failure, crash recovery, and
alternate entry points. Separate unresolved domain/ownership choices from
implementation defects and missing verification. Ground omissions in existing
requirements, invariants, or concrete failure scenarios.

For a consequential action, ask **“What could also be true that would make this action wrong?”** Pair a test where the required evidence permits the action with one where that same evidence is present alongside a conflicting fact. Assert the blocked effect and the reason the caller receives. If evidence can be unavailable, test that case separately.

## Step 2: Deep Modules, Seams & Coupling/Cohesion Gate (Region of Minimum Cost $M$)
Balance module granularity so $\text{Cost(Module Effort)} + \text{Cost(Integration)}$ sits in the **Region of Minimum Cost ($M$)**. Read [deep modules, seams, and Design It Twice](../../.context/references/architecture/deep-modules.md) when placing module boundaries, choosing between real stand-ins vs. ports/adapters, or comparing radically different candidate interfaces for high-risk seams. Audit every proposed interface against the NPTEL taxonomy:
- **Required:** `Data Coupling` (typed value structs) + `Functional Cohesion` (interface simpler to use than to build).
- **Rejected:** `Control Coupling` (boolean mode flags), `Stamp Coupling` (passing whole domain aggregates when 1 field is needed), `Common Coupling` (shared mutable state), `Content Coupling` (reaching past an interface).
- **Guard Rationale:** Before removing, bypassing, or simplifying non-obvious logic, inspect comments, tests, blame, owning contracts, and rejected alternatives. Label inferred reasons explicitly; missing rationale alone does not prove the guard unnecessary or defective.

## Step 3: ATAM & ISO/IEC 25010 Quality Attribute Evaluation
Evaluate architectural candidates against the **ISO/IEC 25010 + AI Quality Model** (Functional Suitability, Performance Efficiency, Reliability/Resiliency, Security/Intervenability, Maintainability/Analyzability, Portability, Explainability/Traceability, and Trustworthiness).

For every architectural proposal, output an explicit **ATAM Decision Matrix**:
- **Sensitivity Points:** Architectural parameters where a small change disproportionately impacts a quality attribute (e.g., batch size governing lock contention).
- **Trade-off Points:** Decisions where improving Quality Attribute A directly degrades Quality Attribute B (e.g., bulk-clearing throughput vs. scheduling responsiveness).
- **Risks & Non-Risks:** Unverified assumptions vs. mechanically proven bounds.

## Step 4: Codify in Tier 3 Cold Memory
Before creating or substantially revising a subsystem contract, read the
[subsystem authoring template](../templates/00-subsystem-template.md)
and use its coverage checklist. Worked examples are illustrative: replace sample
paths, state names, decision IDs, and thresholds with project requirements and
evidence. Keep target design distinct from implemented and verified behavior.

When recovered guard rationale is at risk of being lost, preserve its condition,
forbidden change, failure consequence, and canonical source in the owning
subsystem contract. Keep trade-off rationale in DesignLore and link it from the
contract; edit existing entries in place.

Record accepted trade-offs in `.context/design-lore-taxonomy.json` and update `.context/architecture.l1-l3.md` before implementation begins.

