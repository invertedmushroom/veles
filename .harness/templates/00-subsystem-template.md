# Subsystem specification: [SUBSYSTEM_ID]
@META subsystem=[SUBSYSTEM_ID] | globs=["[OWNING_PATH]"] | specialist=".harness/specialists/cmcts-solver.md" | coupling_target=Data_Coupled | max_cyclomatic_v=10 | status=UNFILLED

## Authoring rules

- Scope each contract to one bounded subsystem. Replace placeholders with actual paths and symbols before registering it in the architecture.
- Use exact signatures, schemas, state transitions, and evidence. Keep the selected specialist relevant to the subsystem.
- Update the contract with changes to public seams, state authority, transitions, or invariants.
- Distinguish target design, present implementation, and verified behavior. Use `not applicable` with a reason when a section does not apply.

## 1. @AUTHORITY_AND_SEAM_CONTRACT

- Responsibility: [one unambiguous responsibility].
- Owning paths: [actual source paths].
- Single-writer state authority: [owner, lifetime, and mutation boundary].
- External dependencies: [typed ports and their owners].

| Operation / symbol | Validated input | Output / error | State effect | Caller / dependency |
| :--- | :--- | :--- | :--- | :--- |

### Coupling and cohesion checks

- Required: typed data coupling and functional cohesion.
- Reject control coupling through mode flags, shared mutable globals, and access to another module's internals.
- Avoid passing whole upstream aggregates where the seam needs only selected typed values.
- Identify who owns validation, effects, and resource disposal at each seam.

## 2. @DYNAMIC_BEHAVIOR_MODEL

State notation: `Initial --event[guard] / action--> NextState`.
Flow notation: `->` synchronous call, `=>` asynchronous result/event,
`::` state mutation, `|` alternative, `&` parallel work.
These operators describe notation only; no application state machine is supplied.

| Current state | Event | Guard | Action / commit boundary | Next state | Failure / recovery |
| :--- | :--- | :--- | :--- | :--- | :--- |

- Normal flow: [actual calls and authoritative state changes].
- Partial-failure / crash flow: [failure window, retained state, and reconciliation owner].
- Cancellation / disposal: [resource lifetime, cleanup, and terminal outcome].
- Concurrency: [writer rules, ordering, backpressure, and applicable bounds].

## 3. !SUBSYSTEM_INVARIANTS_AND_RECOVERY

| Invariant ID | Trigger / rule | Enforcement path::symbol | Verification evidence | Status / gap |
| :--- | :--- | :--- | :--- | :--- |

For applicable rejected simplifications, record the triggering condition,
forbidden change, concrete failure consequence, and design-lore reference.
Do not invent prior incidents or attach fake evidence paths.

## 4. @ATAM_QUALITY_ATTRIBUTES

| Quality attribute | Stimulus and environment | Required response | Measurable bound / evidence | Status |
| :--- | :--- | :--- | :--- | :--- |

- Sensitivity points: [real parameter, affected quality attribute, and measured or required boundary].
- Trade-off points: [competing attributes, selected approach, and rejected alternative].
- Risks: [unverified assumptions and the check needed to resolve them].
- Non-risks: [claims supported by identified guards or verification].

Record actual decisions in `../design-lore-taxonomy.json`. Leave thresholds and
decision IDs unset until the project supplies them.

## 5. @BASIS_PATH_VERIFICATION_SURFACE

- Focused check: [exact command].
- Changed functions and cyclomatic complexity: [actual symbols and V(G), at most 10 per function].
- Independent basis paths: [path-to-test mapping required by the constitution].
- Boundary / failure checks: [applicable cases and expected state preservation].
- Invariant proof or boundary guard: [evidence beyond passing examples].
- Integration / platform checks: [applicable real-environment checks].
- Unverified behavior: [remaining gaps and next verification action].
