# Veles implementation frontier
@META tier=3 | status=IN_PROGRESS | current_milestone=M1_Browser_Adapters_to_M2 | last_updated=2026-11-06

## Current frontier

- **Objective:** Browser-owned durable agent state with ephemeral remote execution.
- **Verified baseline (2026-11-06):**
  - Static harness validation (`prepare_and_eval.py --check-only`) passes.
  - Python harness, client adapters, provider protocol, and browser-skill routing suite (`unittest discover -s tests -v`) passes (73/73).
  - Protocol & M1 memory-backed kernel suites (`tests/protocol.test.ts`, `tests/kernel-m1.test.ts`) execute and pass (9/9) using Web-standard Base64/Crypto APIs.
- **Next task (Active Slice):**
  1. **M1 Browser Persistence Adapters (`src/kernel/idb-storage.ts`, `src/kernel/opfs-blobs.ts`):** Implement concrete `IndexedDB` (`JournalStorageBackend` awaiting `transaction.oncomplete`) and `OPFS` (`BlobBackend` via `navigator.storage.getDirectory()`) adapters behind the existing `src/kernel/` ports.
  2. **M2 Web Worker Agent Runtime (`src/kernel/runtime.ts`, `src/inference/openai-compatible.ts`):** Build the Worker command/event loop, `ContextBuilder` (reconstructing LLM messages strictly from committed `RunJournalRecord[]`), and `OpenAICompatibleAdapter` streaming with `AbortController` cancellation.

```sh
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
rtk proxy python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-m1.test.ts
```

Update this frontier, milestones, and verification results at handoff. Mark
completion only after the corresponding check executes successfully.

## Active slice target seams (M1.B & M2)

- `src/kernel/idb-storage.ts`: Implements `JournalStorageBackend` (`commitAtomic` & `replaceWorkspaceAtomic` inside a single IndexedDB `readwrite` transaction across `workspaces`, `journal`, and `tree_manifests` object stores; resolve only on `tx.oncomplete`).
- `src/kernel/opfs-blobs.ts`: Implements `BlobBackend` (`opfs://blobs/<sha256>`). Write to a temporary file or flush before closing so failed writes never leave partial blobs.
- `src/kernel/runtime.ts`: Owns the run loop (`created -> preparing -> inferring -> awaiting_tool/approval -> executing_tool -> completed`) and boot recovery (`resolveUnfinishedRunTail`).
- `src/inference/openai-compatible.ts`: Pure streaming adapter normalizing SSE chunks into `{ deltaText, toolCalls, usage, finishReason }` with `AbortSignal`.

## Milestones

| Milestone | Present | Remaining |
| :--- | :--- | :--- |
| M0: Protocol | `src/protocol/types.ts`, `validation.ts`; passing `tests/protocol.test.ts` (5/5) | Complete for v0.1 baseline |
| M1: Workspace | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`; passing memory-backed `tests/kernel-m1.test.ts` (4/4) | `idb-storage.ts` & `opfs-blobs.ts` browser adapters; real browser durability & cross-tab check |
| M2: Agent loop | Protocol definitions & state transitions | `src/kernel/runtime.ts` Worker loop, committed-state context builder, `src/inference/openai-compatible.ts`, cancellation |
| M3: Tools/preview | Target approval and protocol contracts | Tool registry (`effectClass`), intent/dispatched checkpoints, approvals, isolated `<iframe sandbox="allow-scripts">` |
| M4: Gateway | Target protocol contract | Ephemeral HTTP/SSE streaming (`services/gateway/`), capability enforcement, bounded execution/cleanup |
| M5: UI/integration | No UI source | Worker-connected UI (`src/ui/`) and end-to-end scenarios |

- [x] Harness mirror, required-file, and injection-path validation.
- [x] Five browser specialist routing/registration tests and one isolated evaluation-preparation test.
- [x] Protocol suite executes and passes (`tests/protocol.test.ts`).
- [x] Kernel suite executes and passes with memory backends (`tests/kernel-m1.test.ts`).
- [ ] Real browser persistence (`IndexedDB`/`OPFS`) and cross-tab integration checks pass.
- [ ] M2 Worker agent loop & streaming inference suite passes (Scenarios 3 & 9).

## Acceptance scenarios

| Scenario | Required observation | Current evidence |
| :--- | :--- | :--- |
| 1 | Gateway loss during inference recovers deterministically | Not implemented |
| 2 | Gateway loss during tool execution has a defined outcome | Not implemented |
| 3 | Reload preserves committed state and interrupts the active run | Memory reload verified; Worker/stream interruption pending (M2) |
| 4 | Dispatched non-idempotent tools are never blindly replayed after gateway restart | Protocol resolver verified (`tests/protocol.test.ts`); gateway integration pending |
| 5 | A second tab is a read-only observer and cannot mutate the workspace | Verified with `InMemoryLockProvider` (`tests/kernel-m1.test.ts`); browser check pending |
| 6 | Quota failure preserves committed metadata and file mappings | Verified with `InMemoryBlobBackend` & `InMemoryJournalBackend` (`tests/kernel-m1.test.ts`) |
| 7 | Corrupt archives are rejected without publishing invalid state | Verified with SHA-256 tamper & rollback test (`tests/kernel-m1.test.ts`) |
| 8 | Preview origin isolation and gateway capability enforcement hold | Lexical path confinement verified (`tests/protocol.test.ts`); iframe/gateway pending |
| 9 | Provider/model switching preserves run isolation | Pending M2 (`src/inference/openai-compatible.ts`) |
| 10 | Gateway expiry retains no user content | Not implemented (M4) |

## Decisions and handoff notes

- Keep `src/protocol/` and `src/kernel/` seams until a second consumer justifies more packages.
- Preserve distinct `ToolIntentLogged` and `ToolDispatched` records for crash recovery.
- Archive methods live in `WorkspaceKernelStore` using Web-standard Base64 (`btoa`/`atob`); no Node `Buffer` dependency remains in `src/kernel/`.
- The browser skill retains its supporting evaluation suite in `.context/evals/typescript-browser-apps/`.
- Template synchronization adds Google workspace hooks/MCP, the shared regression
  suites, and `uv.lock`. Use `rtk proxy uv sync --locked` for Python tooling.
  Veles retains its application requirements and contracts; imported harness
  decisions use DL-0004/DL-0005. Live client hook enforcement remains unverified.
- All three configured Google `uv` hook commands pass native-event fixtures in
  Veles. Both Google MCP launch entries initialize from the Veles root: graph
  exposes seven tools, context exposes four and finds Veles's application and
  Google contracts. No model prompt or live GUI hook enforcement was exercised.
