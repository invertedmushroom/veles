# Deep Modules, Seams, and Design It Twice

Design **deep modules** (Ousterhout): substantial behavior, invariants, and complexity hidden behind a small, hard-to-misuse interface placed at a clean seam. Avoid shallow pass-through wrappers that add indirection without absorbing complexity.

## Shared Vocabulary

Use these terms precisely during design and refactoring:
- **Module:** Any unit with an interface and an implementation (function, class, package, or subsystem slice).
- **Interface:** Everything a caller must know to use the module correctly — type signatures, invariants, ordering rules, error modes, and resource/lifetime contracts.
- **Implementation:** The hidden body behind the interface.
- **Seam:** A boundary where one implementation can be replaced by another (e.g., production adapter vs. in-memory test adapter).
- **Adapter:** A thin translation layer at a seam that maps between the module's port and an external protocol or runtime.

## 4-Category Dependency Seam Rule

Choose the seam mechanism by dependency category instead of wrapping everything in ports:

1. **In-process & owned:** Merge or deepen directly into one cohesive module. Do not invent an abstract port or mock an internal collaborator.
2. **Local stateful (DB, filesystem, IndexedDB/OPFS):** Deepen the module and test it against a real local stand-in (temp directory, test DB, deterministic in-memory storage). Keep the seam internal.
3. **Remote but owned (your own gateway, worker, or service):** Define a typed **port** at the seam. Production uses an HTTP/RPC/MessagePort adapter; tests inject an in-memory adapter so the core logic stays in one deep module.
4. **True external (third-party API, OS hardware, clock/RNG):** Inject a minimal SDK-style port (one typed method per operation, not a generic `fetch`) and provide a mock adapter in tests.

## Seam Discipline

- **One adapter = a hypothetical seam; two adapters = a real seam.** Do not add an interface/port with only one caller and no boundary testing need.
- **The interface is the test surface.** If testing requires reaching past the interface or mocking internal helpers, the seam is in the wrong place or the module is too shallow.
- **Hotspot-first deepening:** When refactoring an existing codebase, inspect commit churn (`git log --oneline -n 50 --stat`) to target modules that actually change frequently rather than abstracting stable code.

## Design It Twice (Parallel Interface Exploration)

Your first interface design is rarely the best. For high-risk seams or hard-to-reverse public APIs:
1. Frame the problem space first: state constraints, dependency categories (1–4 above), invariants, and a rough sketch.
2. Explore **2–3 radically different candidate interfaces** (using fresh-context parallel subagents when available), each optimizing a different constraint:
   - **Candidate A (Minimal surface):** 1–3 entry points max; maximize leverage per entry point.
   - **Candidate B (Extensibility):** Clean extension points for anticipated caller variations.
   - **Candidate C (Ergonomics):** Optimize for the most common call site with zero boilerplate.
3. Compare candidates on interface size, caller mistake-proofing, testability through the public surface, and ATAM trade-offs. Select or synthesize the strongest interface and record the rejected alternatives in `.context/design-lore-taxonomy.json`.
