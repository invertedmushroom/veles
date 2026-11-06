# Development Tooling
@META subsystem=tooling | globs=[".mcp.json", ".codex/config.toml", "pyproject.toml", ".vscode/**", ".gitignore", ".harness/tools/**"] | specialist=".harness/tools/ast-grep.md"

## Ownership and storage

- `CONSTITUTION.md`, `AGENTS.md`, and `CLAUDE.md`: identical project instructions, including the RTK default and graph workflow pointer.
- `.mcp.json`: project MCP server configuration; launches `code-review-graph==2.3.9` with `uvx` and `.context/mcp_context_server.py` with `uv run` from the repository root.
- `.codex/config.toml`: matching Codex MCP launch definitions; omit `cwd` and open the client at the repository root. In the installed Codex runtime, `cwd = ".."` starts the context server outside the checkout: native MCP discovery returns zero tools. Removing that override restores all four tools. The client must trust the project before loading its configuration. Regression tests compare command/argument parity against `.mcp.json` and reject a working-directory override.
- `pyproject.toml`: non-package uv project (`package = false`); `uv sync --locked` creates `.venv` without inventing an application module. `uv.lock` tracks project resolution; inline script dependencies remain separate.
- `.vscode/settings.json`: `${workspaceFolder}/.venv` interpreter directory, portable between checkouts and operating systems.
- `.context/plan.md`: required session handoff and adoption checklist. It is versioned input to static validation, not a generated local artifact.
- `.code-review-graph/`: ignored, rebuildable local graph and generated artifacts. It is not the sole copy of a contract or architectural decision.
- `.autoresearch/traces/`: ignored local evaluation traces and live hook logs.
- `.context/**/*.md`: versioned subsystem contracts and operational knowledge.
- `.harness/tools/ast-grep.md`: on-demand structural search and rule authoring guidance.
- `.github/hooks/decision-gates.json` and `.harness/gates/copilot_gate.py`: native Copilot hooks and the adapter to shared gate policy; see `copilot-hooks.md`.
- `.env` and `.env.*`: ignored local environment files; `.env.example` remains tracked. Untracking `.env` preserves the local file.

## Graph workflow

1. Request `get_minimal_context_tool` with the current task and explicit repository root.
2. If the graph is missing or stale, call `build_or_update_graph_tool`; refresh after source edits even when the Git commit has not changed.
3. Use `query_graph_tool` for specific `callers_of`, `callees_of`, `references_to`, or `tests_for` relationships. Use `get_impact_radius_tool` before cross-file edits and `detect_changes_tool` for reviews.
4. Set `detail_level="minimal"` where supported. Narrow targets, depth, and result limits; expand only when the initial result leaves a specific question unanswered.
5. Verify findings against current source. Missing edges or an empty result do not establish that a change is safe.

The local graph build indexes tracked source files. Newly created untracked tests may be absent from its coverage relationships even after a full rebuild; verify them through the current source and executable test results.

The graph server exposes these seven tools: `build_or_update_graph_tool`, `get_minimal_context_tool`, `get_impact_radius_tool`, `query_graph_tool`, `detect_changes_tool`, `list_graph_stats_tool`, and `get_docs_section_tool`.

The separate `codified-context-tier3` server exposes `list_subsystems`, `find_relevant_context`, `suggest_agent`, and `query_design_lore`. Its repository root is derived from the script location; start it from the repository root so the relative launch path resolves correctly. The script declares `mcp>=1.0.0,<2`: SDK 2 removes the `mcp.server.fastmcp` import used here. Retain the upper bound until the server is explicitly migrated; see the [SDK compatibility guidance](https://github.com/modelcontextprotocol/python-sdk/blob/main/docs/get-started/installation.md).

## Accepted trade-offs

| Decision | Benefit | Cost or boundary |
| :--- | :--- | :--- |
| Keep Markdown contracts in Git and ignore the derived graph. | Contracts remain reviewable with code; indexes can be rebuilt. | Each checkout needs its own graph build and refresh. |
| Pin the graph runner in `.mcp.json` and expose a small tool set. | Repeatable startup and focused agent context. | CLI setup examples must follow version changes; specialist tools can be enabled when needed. |
| Keep ast-grep procedures in Tier 2 guidance. | Structural tools are available without loading their full instructions on every turn. | Load the guide before structural edits; add lint rules only for established contracts. |

RTK and ast-grep use the executables on PATH. Graph embeddings and external model providers are not required by this configuration. The first `uvx` invocation may download the pinned package and its dependencies.

## Verification

- Run the version, build, status, update, and structural-search commands in `README.md` from the repository root.
- Run `rtk proxy uv sync --locked` and use `rtk proxy uv run python ...` for checks with the local interpreter.
- Check that `.mcp.json` parses and that both servers initialize with their configured tool sets; exercise graph statistics, `suggest_agent`, and `find_relevant_context`.
- Confirm that `.code-review-graph/` and `.autoresearch/traces/` are ignored.
- Run `rtk proxy python .autoresearch/prepare_and_eval.py --check-only` for static checks without evaluation side effects. It enforces byte-identical constitution mirrors, required tooling files, and gate injection targets that are existing files within the repository.
- Run `rtk proxy python -m unittest discover -s tests -v` for regressions covering mirror drift, invalid injection paths, check-only output preservation, normal evaluation, and mocked provider requests.
