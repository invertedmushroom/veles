# Veles implementation frontier
@META tier=3 | status=IN_PROGRESS | current_milestone=M1 | last_updated=2026-11-06

## Current frontier

- **Objective:** Browser-owned durable agent state with ephemeral remote execution.
- **Blocker:** Both application suites fail during TypeScript parsing. Examples include `ProtocolCommandRequest<TPayload unknown>` and `Promise<Uint8Array null |>`; related declarations in `src/kernel/journal.ts` also need repair.
- **Next task:** Repair syntax in the existing protocol/kernel files, then execute both suites and address failures before claiming M0/M1 completion.
- **Present drafts:** `src/protocol/types.ts`, `src/protocol/validation.ts`, `src/kernel/journal.ts`, `src/kernel/blobs.ts`, `src/kernel/lock.ts`.
- **Verified, 2026-11-06:** Static harness validation and six harness integration tests pass, including isolated skill-eval preparation. Application assertions do not execute.

```sh
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
rtk proxy python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-m1.test.ts
```

Update this frontier, milestones, and verification results at handoff. Mark
completion only after the corresponding check executes successfully.

## Milestones

| Milestone | Present | Remaining |
| :--- | :--- | :--- |
| M0: Protocol | Draft types, validators, transitions, recovery resolver; `tests/protocol.test.ts` | Syntax repair, passing suite, validation coverage review |
| M1: Workspace | Draft store, blobs, memory backends, Web Locks adapter; `tests/kernel-m1.test.ts` | Passing suite; IndexedDB/OPFS backends; real browser durability and coordination |
| M2: Agent loop | Protocol definitions | Worker loop, committed-state context builder, provider adapter, cancellation |
| M3: Tools/preview | Target approval and protocol contracts | Tool registry, intent/dispatched checkpoints, approvals, isolated iframe |
| M4: Gateway | Target protocol contract | Ephemeral HTTP streaming, independent capability enforcement, bounded execution/cleanup |
| M5: UI/integration | No UI source | Worker-connected UI and end-to-end scenarios |

- [x] Harness mirror, required-file, and injection-path validation.
- [x] Five browser specialist routing/registration tests and one isolated evaluation-preparation test.
- [ ] Protocol suite executes and passes.
- [ ] Kernel suite executes and passes with memory backends.
- [ ] Real browser persistence and cross-tab integration checks pass.

## Acceptance scenarios

| Scenario | Required observation | Current evidence |
| :--- | :--- | :--- |
| 1 | Gateway loss during inference recovers deterministically | Not implemented |
| 2 | Gateway loss during tool execution has a defined outcome | Not implemented |
| 3 | Reload preserves committed state and interrupts the active run | Worker/persistence integration pending |
| 4 | Dispatched non-idempotent tools are never blindly replayed after gateway restart | Draft protocol assertions; suite cannot parse |
| 5 | A second tab is a read-only observer and cannot mutate the workspace | Draft memory-lock test; browser check pending |
| 6 | Quota failure preserves committed metadata and file mappings | Draft memory-backend test; browser storage check pending |
| 7 | Corrupt archives are rejected without publishing invalid state | Draft kernel test; suite cannot parse |
| 8 | Preview origin isolation and gateway capability enforcement hold | Draft lexical path test; iframe/gateway pending |
| 9 | Provider/model switching preserves run isolation | Not implemented |
| 10 | Gateway expiry retains no user content | Not implemented |

## Decisions and handoff notes

- Keep `src/protocol/` and `src/kernel/` seams until a second consumer justifies more packages.
- Preserve distinct `ToolIntentLogged` and `ToolDispatched` records for crash recovery.
- Archive methods are drafted in `WorkspaceKernelStore`; no separate `archive.ts` exists.
- The browser skill retains its supporting evaluation suite in `.context/evals/typescript-browser-apps/`; blank authoring scaffolds remain in the separate template.
- Earlier M0 completion claims were not supported by this checkout's executable tests; this plan records the observed baseline.
