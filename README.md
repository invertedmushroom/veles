# Veles

A browser-native agent runtime under development. The target architecture keeps
workspace files, conversations, approvals, and the run journal in a browser Worker
using IndexedDB and OPFS. A future gateway provides ephemeral inference and tool
execution. See the [architecture](.context/architecture.l1-l3.md).

## Current state

| Area | Present | Status |
| :--- | :--- | :--- |
| Protocol | Types, validators, transitions, recovery decisions | Draft; TypeScript parse errors block tests |
| Kernel | Journal, blobs, memory backends, leases, archive methods | Draft; browser persistence is not implemented |
| Worker loop, UI, gateway | Design contracts | Planned |
| Development harness | Instructions, routing, context retrieval, skill eval preparation | Static validation and six Python integration tests pass |

Both application suites currently stop before assertions execute. The
[active plan](.context/plan.md) records the syntax blocker and next development task.
There is no root `package.json`, application build, or typecheck script yet.

## Checks

Run from this repository's root. Python checks use the standard library. The
application command uses Node's built-in TypeScript stripping; the current
baseline was checked with Node 26.12.1.

```sh
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
rtk proxy python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-m1.test.ts
```

The Python checks validate the development harness. The Node command currently
reproduces application syntax failures; application behavior is not verified.

## Project context and tooling

- [Kernel contract](.context/subsystems/browser-kernel.md): source, storage/lease contracts, and browser integration gaps.
- [Execution protocol](.context/subsystems/execution-protocol.md): envelopes, acknowledgements, and recovery rules.
- [Browser specialist](.harness/specialists/typescript-browser-apps.md): conditional browser-runtime and PWA guidance.
- [Operational notes](.context/symptom-cause-fix.md): observed local failures and probes.
- [Development tooling](.context/subsystems/tooling.md): MCP, graph maintenance, and local artifacts.
- [Decision gates](.context/subsystems/decision-gates.md): routing and client hook boundaries.

Keep `CONSTITUTION.md`, `AGENTS.md`, and `CLAUDE.md` byte-identical. Blank authoring
scaffolds remain in the separate template. The browser specialist's
[evaluation suite](.context/evals/typescript-browser-apps/EVALUATION.md) stays with
the skill and runs explicitly in temporary workspaces. Its intentionally incomplete
fixtures are not Veles application tests.

Install RTK, uv, and ast-grep on PATH. Open the agent client at the Veles repository
root so `.mcp.json` and `.codex/config.toml` launch the local servers correctly.
The context server declares its MCP dependency inline for uv. Verify hook discovery
and enforcement in the intended client session.

Graph databases, Python environments, and traces are local artifacts:

```sh
rtk proxy uvx --from code-review-graph==2.3.9 code-review-graph build --repo .
```
