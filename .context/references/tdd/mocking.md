# Boundary-Only Mocking

## Where Mocking Is Allowed

Mock **only at true system boundaries** you do not control or cannot run deterministically in tests:
- External third-party APIs (payments, email, third-party LLM providers)
- Non-deterministic clocks, timers, and randomness
- Network transports across remote service boundaries (via an in-memory port adapter)

Do **not** mock:
- Your own modules, classes, or domain helpers
- Internal collaborators across in-process seams
- Local stateful storage when a real fast local stand-in exists (in-memory SQLite, temp directory, fake IndexedDB/OPFS backend)

## Designing Clean Test Seams

1. **Inject external dependencies at the seam:** Pass boundary ports into the module instead of constructing external SDK clients inside business logic.
2. **Prefer typed SDK-style port methods over generic fetchers:** Expose one focused method per operation (`getUser(id)`, `createOrder(data)`) instead of one generic `fetch(url, opts)` multiplexer. Per-operation methods eliminate conditional routing logic inside test doubles and preserve static typing.
3. **Keep seam adapters honest:** One adapter means a hypothetical seam; only introduce an abstract port when a real boundary requires swapping production transport for an in-memory test adapter or multiple concrete backends exist.
