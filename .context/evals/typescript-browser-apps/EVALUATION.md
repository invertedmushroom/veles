# Browser specialist evaluation

This bundle evaluates `.harness/specialists/typescript-browser-apps.md` using
isolated synthetic tasks. Domain references live in `.context/references/typescript-browser-apps/`.
Fixtures and grading checks are supporting resources, separate from application
tests. Run them explicitly when evaluating changes to the specialist.

| Task | Behavior exercised |
| :--- | :--- |
| Manifest-only deployment | App identity and standalone presentation without adding a service worker |
| Durable draft storage | Restoration, autosave, and incompatible-schema preservation |
| Camera lifetime | Acquisition, replacement, and disposal |

## Prepare and grade

Use Node with TypeScript type stripping and Python 3. From the repository root:

```sh
rtk proxy python .context/evals/typescript-browser-apps/run.py prepare
```

Preparation copies deliberately incomplete fixtures to new system temporary
workspaces and prints each request and location. Build the manifest fixture
with `rtk npm run build` inside its workspace before grading its artifacts.

```sh
rtk proxy python .context/evals/typescript-browser-apps/run.py grade manifest <manifest-workspace>
rtk proxy python .context/evals/typescript-browser-apps/run.py grade storage <storage-workspace>
rtk proxy python .context/evals/typescript-browser-apps/run.py grade camera <camera-workspace>
```

Grade untouched fixtures first to establish defect detection. Give each task to
an independent fresh-context agent with the specialist, relevant references, and
its fixture workspace. Keep grading checks and prior conclusions outside that
agent's input. After completion, grade the same workspace again and review the
diff and final report for scope, relevant guidance, and declared limitations.

Use a fresh preparation for each independent evaluation. Preserve fixture source
and grading assertions when inspecting generated solutions. These checks measure
synthetic artifacts and stubbed ports; they do not certify real browser installs,
physical cameras, native skill discovery, or the specialist's full behavior.
Record new run results outside this reusable guide.

## Headless runs and autoresearch

Copy `.autoresearch/runner.example.json` to `.autoresearch/runner.local.json` and
configure its `argv` for an installed, authenticated agent. The example uses
`codex exec --sandbox workspace-write --skip-git-repo-check --ephemeral --json -`:
it accepts the request on stdin and runs outside a Git checkout. See the official
[non-interactive mode documentation](https://learn.chatgpt.com/docs/non-interactive-mode).
Choose a model explicitly in `argv` when comparing prompt candidates.

Runner configuration contains an argv list and integer `timeout_sec` (default
600). Commands run without a shell, with the fresh fixture as their current
directory and a UTF-8 task request on stdin. Optional `{workspace}` and
`{request_file}` placeholders are replaced literally in argv elements. Use an
absolute path for a custom wrapper outside the fixture. Authentication comes
from the runner's existing login/environment; keep credentials out of this file.

```sh
rtk proxy python .context/evals/typescript-browser-apps/run.py headless manifest --runner .autoresearch/runner.local.json --output .autoresearch/traces/manual-manifest-001
```

Each invocation copies one fixture to system temp and snapshots the current
specialist and its reference manuals into that workspace. Minimal fixture-local
architecture/plan pointers avoid inheriting an adopting application's design.
Checks and prior solutions are not copied. This separates inputs by convention;
filesystem read restrictions depend on the configured runner's sandbox.

The output directory must be new. It contains `result.json`, the guidance hash,
runner argv, workspace path, and raw solver/grader logs. The workspace is retained
for inspection. Solver failure or timeout skips grading and scores zero. A
successful solver must also pass the unchanged external Node grader to score one.
Timeouts terminate the process tree where supported; if tree termination is
unavailable, the immediate process is still stopped. No automatic retry occurs.

To record Pareto vectors, copy `.autoresearch/tasks.example.json` to
`.autoresearch/tasks.json` (merge its three entries if tasks already exist), then:

```sh
rtk proxy python .autoresearch/prepare_and_eval.py --candidate browser-baseline
```

Each browser case becomes a separate task dimension. Results and per-case logs
live under `.autoresearch/traces/<run_id>/`; `pareto_frontier.json` records the
vectors even when behavioral tasks fail. The evaluator exits nonzero for any
failed task. Keep the task set, runner/model settings, and grading checks fixed
within a comparison; use a separate saved frontier when changing them.

The examples are inert until copied: no active task or runner configuration is
installed by the template. Static `--check-only` never launches agents or writes
evaluation artifacts. Regression tests use fake solvers; they establish bridge
behavior, not any model's ability to solve the tasks.
