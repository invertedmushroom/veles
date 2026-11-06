# Development tooling
@META subsystem=tooling | globs=[".mcp.json",".codex/**",".agents/**","pyproject.toml","uv.lock",".vscode/**",".harness/tools/**"] | specialist=".harness/tools/ast-grep.md"

## Ownership

- `CONSTITUTION.md`, `AGENTS.md`, and `CLAUDE.md` are byte-identical Tier 1 entry points.
- `.harness/` contains specialist guidance, procedures, and gate implementation.
- `.context/plan.md` holds the project's current objective, frontier, and verification gaps.
- `.context/architecture.l1-l3.md` and subsystem contracts describe actual project seams and target invariants.
- `design-lore-taxonomy.json` holds project decisions; an empty JSON list is valid before decisions exist.
- `symptom-cause-fix.md` holds actionable project troubleshooting; a new project starts with an empty table.
- Local credentials, environments, graph indexes, and execution traces are ignored runtime artifacts.

## Environment and MCP

`pyproject.toml` is a non-package Python tooling project. `uv.lock` records its
resolution. VS Code selects `${workspaceFolder}/.venv`; prepare it with `uv sync --locked`.
Customize project metadata when adopting the template. Standalone MCP scripts
resolve their inline dependencies separately from the project environment.

`.mcp.json` and `.codex/config.toml` launch the graph and Tier 3 context servers.
Google's `.agents/mcp_config.json` uses the same definitions under `harness-`
names to reduce collisions with global servers. Open the checkout root and
inherit its working directory. Codex requires project trust before loading
project configuration; client discovery and hook enforcement need session checks.

The graph runner is pinned to `code-review-graph==2.3.9`. The context script uses
`mcp>=1.0.0,<2` for the v1 FastMCP API and exposes subsystem, context, specialist,
and design-lore lookup. See [decision gates](decision-gates.md),
[Copilot hooks](copilot-hooks.md), and [Google hooks](antigravity-hooks.md).

## Graph and structural search

Request minimal graph context with the explicit repository root; refresh a
missing or stale graph. Query only relevant relationships and impact paths, and
confirm findings against source. Untracked files may be absent from the index.
Build each checkout's graph independently. RTK prefixes shell commands;
`rtk proxy` preserves full output. Load `.harness/tools/ast-grep.md` for structural work.

## Verification

```sh
rtk proxy uv sync --locked
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
```

Static checks require registered files, identical constitution mirrors, and
existing repository-relative injection targets. Empty decision logs are accepted
only as valid JSON lists; other required contracts retain the minimum-content guard.
Tests cover native client adapters, routing, mocked provider protocols, MCP
configuration parity, and static checks. Specialist evaluations in
`.context/evals/typescript-browser-apps/` run explicitly in temporary workspaces.

Static-validation fixtures copy the evaluator and required files before importing
the evaluator from that temporary checkout. Routing/process helpers and derived
paths therefore bind to the fixture. Reassigning `ROOT` after import does not
reload helper modules or recompute derived paths. If a test changes helper source
or needs a missing helper to bind as `None`, import a fresh evaluator from the
fixture. Required-file checks still detect deletion after a helper was loaded.

## Behavioral evaluation seam

`.autoresearch/prepare_and_eval.py` loads optional `tasks.json`. No active task
configuration ships in the template. A task has a unique alphanumeric/hyphen/
underscore `task_id`, exactly one of `test_argv` or legacy `test_command`, and an
optional integer `timeout_sec` from 1 to 86400 (default 120). Argv commands bypass
the shell and expand `{python}`, `{repo_root}`, and `{trace_dir}` literally within
each element. Legacy command strings retain their shell behavior.

`.autoresearch/task_process.py` owns subprocess lifecycle and raw output files.
It feeds UTF-8 input when requested, sets Python subprocess I/O to UTF-8, and
records launch errors and timeouts. Timeout cleanup attempts process-tree
termination, with immediate-process termination as fallback. Task validation
completes before any configured command starts. Failures score zero and later
tasks continue; malformed configuration fails without updating the frontier.
Normal evaluation records per-task Pareto vectors and exits nonzero when any
task fails. Static checks neither launch tasks nor create evaluation artifacts.

Optional domain adapters can prepare fixture workspaces, snapshot mutable skill
guidance, invoke a configured headless runner, then grade with fixed external
checks. The browser adapter and example configs are described in its
[evaluation guide](../evals/typescript-browser-apps/EVALUATION.md). Solver failure
skips grading. Workspaces and raw results are retained for review; an isolated
working directory alone does not enforce filesystem access restrictions.

Compare candidates under the same task IDs, grading checks, and runner/model
settings. Keep reusable docs free of run scores; inspect ignored traces instead.
The example JSON files are inert. `runner.local.json` is ignored; credentials
come from the installed runner's environment or login.

## Subsystem contract authoring

The constitution's Trigger Table requires the architecture specialist and
`.harness/templates/00-subsystem-template.md` before creating or substantially revising a
subsystem contract. The specialist links to that same guide. Treat its worked
examples as illustrative and fill contracts with project-specific evidence.

Template folders have no automatic discovery behavior. Tier 3 MCP search indexes
subsystem pages, registered domain references, architecture, and troubleshooting; templates outside that scope
are loaded through these explicit instructions. Static validation requires the
registered authoring guide to remain present.

## Domain pack registration

Core architect, solver, debugger, review, and structural-search guidance remains
part of the base harness. Domain packs are optional. The bundled browser pack is
registered in `.harness/gates/decision-gates.json`; add another condition to use a
new specialist without changing Python routing code.

Each condition supplies `id`, `condition`, `inject_path`, and `cold_memory`.
Optional `references` lists supporting files. `keywords` use case-insensitive
word boundaries; `globs` use Python `fnmatch` on slash-normalized path tokens,
with a leading `**/` also matching zero directories. `priority` chooses a
single MCP recommendation (higher wins; configuration order breaks ties).
`paradigm` selects the reasoning notation; at most one condition can set
`fallback: true`. Prompt hooks can inject several matching specialists.

All registered paths must name files inside the checkout. Static checks derive
specialist/reference dependencies and the harness hash from the current registry.
To remove a domain pack, remove its condition first, then delete its specialist,
references, and optional evaluation bundle. Core validation stays applicable.
Browser-specific integration tests skip when that pack is unregistered.

Actual architectural contracts belong in `.context/subsystems/`; reusable manuals
belong in `.context/references/<domain>/`. `list_subsystems` lists actual contracts.
Context search also reads registered manuals, including manuals co-located with a
specialist. Unregistered manuals and evaluation fixtures are outside normal lookup.

## Memory maintenance

Keep current contracts and actionable recovery rules in context. Keep development
narrative and completed integration steps in Git history. A reusable template
starts with an unfilled project plan and architecture, an empty decision list,
and an empty incident table. Adopting projects fill those files from their own
requirements and evidence. Do not carry workstation observations or another
project's milestones into a new project.

## Veles application contracts

The Veles evaluator additionally requires `browser-kernel.md` and
`execution-protocol.md`. The generic template owns no application contracts and
uses an unfilled authoring scaffold. Keep these required-file differences when
updating shared tooling. Application acceptance remains owned by the kernel,
protocol contracts, and the active project plan.
