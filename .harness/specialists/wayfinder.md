---
name: wayfinder
role: Multi-Session Decision Mapping Specialist (Explicit Invocation)
trigger: Explicit user request to plan a large, ambiguous multi-session effort before committing to an implementation plan
---

# Wayfinder (Multi-Session Decision Mapping)

Use Wayfinder when an effort is too large or ambiguous for one agent session and the route to the destination is not visible yet. Wayfinding produces **decisions**, not premature code.

## Core Principles

1. **Plan decisions, not implementation steps:** Each ticket resolves one concrete uncertainty or architectural question, sized to fit inside a single focused session. Once nothing remains to decide, hand off to implementation (`system-architect-atam.md` -> `cmcts-solver.md` / `tdd.md`).
2. **Map as index, never a store:** Keep one concise map file (e.g., linked from `.context/plan.md` at `.context/plans/<epic>-map.md`). Every resolved decision lives in exactly one ticket file under `.context/plans/<epic>/`; the map holds only a one-line gist and a link so context stays cheap to load every session.
3. **Refer by name:** Always cite the map and tickets by their human-readable titles (wrapping links), never bare numbers or cryptic slugs.

## Map Layout (`.context/plans/<epic>-map.md`)

```markdown
# <Epic Title> — Wayfinder Map

## Destination
<1–2 lines defining what reaching the end of this map looks like: a locked spec, DesignLore decisions, or migration blueprint.>

## Standing Constraints
<Domain constraints, owning subsystem contracts, and preferences every session must respect.>

## Open Decision Tickets
- [<Ticket Title>](<epic>/<slug>.md) — `[research | prototype | grilling | task]` (blocks: <optional ticket>)

## Decisions So Far
- [<Closed Ticket Title>](<epic>/<slug>.md): <one-line gist of the locked decision>

## Not Yet Specified (Fog of War)
- <In-scope unknowns too blurry to ticket yet; graduate into tickets as the frontier clears.>

## Out of Scope
- <Explicitly excluded items; closed, never graduates.>
```

## Ticket Types (`.context/plans/<epic>/<slug>.md`)

Each ticket states **one question** and its resolution artifact:
- **`research`:** Inspect codebase, contracts, or external specs to establish facts and constraints.
- **`prototype`:** Build a small throwaway spike to test a risky assumption or performance bound; record findings and delete throwaway code.
- **`grilling`:** Interview the user one question at a time to resolve product or design trade-offs where only human judgment can decide.
- **`task`:** Concrete prerequisite artifact (e.g., update `.context/subsystems/<module>.md` or record a decision in `.context/design-lore-taxonomy.json`).

## Session Loop

1. Read the epic map first to orient on **Destination**, **Standing Constraints**, and **Decisions So Far**.
2. Pick the highest-leverage unblocked ticket (or propose the next ticket from **Not Yet Specified**).
3. Execute only that ticket's investigation/interview and record its resolution in the ticket file.
4. Move the ticket on the map from **Open Decision Tickets** to **Decisions So Far** with a one-line gist, update **Not Yet Specified** / **Out of Scope**, and stop at a clean handoff boundary.
5. Promote settled trade-offs to `.context/design-lore-taxonomy.json` and seam invariants to `.context/subsystems/` before starting full implementation.
