# Agent harness template

The template keeps project instructions in `CONSTITUTION.md`, task-specific guidance in `.harness/`, and versioned subsystem contracts in `.context/`.
`AGENTS.md` and `CLAUDE.md` contain the same constitution; keep all three entry points synchronized.

## Bootstrap a checkout

Run from the repository root with Python 3.13 or newer and the tools below on PATH:

```sh
rtk proxy uv sync --locked
rtk proxy uv run python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run python -m unittest discover -s tests -v
```

This creates `.venv` without building an application package. The template contains harness scripts, not an installable `src/three` module; add packaging metadata when a real application requires it. VS Code selects the checkout's `.venv`. The committed `uv.lock` records the project environment; standalone MCP script dependencies are declared inline and resolved separately by uv.

When copying the template into a new project, use a new Git history and customize `pyproject.toml`, [.context/plan.md](.context/plan.md), and [.context/architecture.l1-l3.md](.context/architecture.l1-l3.md). The subsystem authoring template contains illustrative state machines and paths to replace with actual project contracts. Graph databases, virtual environments, and evaluation traces are local artifacts.

## Tool setup

Install [uv](https://docs.astral.sh/uv/getting-started/installation/), [RTK](https://github.com/rtk-ai/rtk), and [ast-grep](https://ast-grep.github.io/guide/quick-start.html) on your PATH. RTK and ast-grep are command-line development tools.

```sh
rtk --version
rtk proxy uv --version
rtk proxy ast-grep --version
```

### code-review-graph

The project `.mcp.json` runs `code-review-graph==2.3.9` through `uvx`. MCP clients that support this configuration file can load it from the repository root. Codex uses the matching server entries in `.codex/config.toml`. Both configurations inherit the client's working directory: open or launch the client at the repository root. Keep both launch definitions synchronized; regression tests check their parity. See the official [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp). Use an existing connection when the client already provides this server.

Build the local graph before using it:

```sh
rtk proxy uvx --from code-review-graph==2.3.9 code-review-graph build --repo .
rtk proxy uvx --from code-review-graph==2.3.9 code-review-graph status --repo .
```

After source changes, refresh it with:

```sh
rtk proxy uvx --from code-review-graph==2.3.9 code-review-graph update --repo .
```

The graph database and generated artifacts live in the ignored `.code-review-graph/` directory. Markdown contracts remain tracked in Git. The configured server exposes seven tools for graph maintenance, focused context, relationship queries, review impact, statistics, and documentation. Embeddings are optional and are not configured.

### Tier 3 context retrieval

The same `.mcp.json` also registers `codified-context-tier3`, launched with `uv run .context/mcp_context_server.py` from the repository root. It exposes `list_subsystems`, `find_relevant_context`, `suggest_agent`, and `query_design_lore` for the constitution's routing and cold-memory lookup rules. `uv` installs the script's inline `mcp>=1.0.0,<2` dependency on first use; this keeps the existing `FastMCP` server compatible with the SDK's v1 API.

### RTK and ast-grep

Use `rtk` for shell commands. Use `rtk proxy` for complete output, JSON, and commands without a dedicated RTK subcommand:

```sh
rtk git status --short
rtk proxy ast-grep run --lang python --pattern 'subprocess.run($$$ARGS)' .autoresearch
```

Load [the ast-grep guide](.harness/tools/ast-grep.md) when a task needs structural search, repeated rewrites, or lint rules. See [the tooling contract](.context/subsystems/tooling.md) for the graph workflow and storage boundaries.

## Static checks and regression tests

```sh
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
rtk proxy python -m unittest discover -s tests -v
```

`--check-only` validates required files, byte-identical constitution entry points, and gate injection paths. It returns a failing exit code for drift, missing files, or invalid gate configuration without running behavioral tasks or creating evaluation traces or Pareto data. Omit the flag for normal evaluation and trace recording. Local hook logs and evaluation traces under `.autoresearch/traces/` are ignored by Git.

## Codex and Claude hooks

`.codex/hooks.json` and `.claude/settings.json` configure prompt routing, tool-use checks, and a stop guard using the shared runner. Codex loads project configuration only for trusted projects; review its hooks in the client's Hooks UI or CLI `/hooks`. See the official [hook reference](https://learn.chatgpt.com/docs/hooks). Open the intended checkout as the client workspace and verify hook discovery there.

Without provider credentials, routing uses explicit whole-word keywords in `decision-gates.json`. Scores of `1.0` indicate a deterministic keyword match, not calibrated model confidence. Custom conditions without keyword metadata retain the original description-overlap fallback. This heuristic does not interpret negation or task intent.

With an inherited `OPENAI_API_KEY`, the runner uses the [Decisions API](https://developers.openai.com/api/docs/guides/decisions): typed `questions`, batched predicates, and typed `answers`. URL/model overrides remain supported. Jev credentials take precedence when both providers are present. Provider failures are logged and do not block the prompt or stop event; deterministic tool-path checks remain local. Provider tests use mocked HTTP responses, so live account access is a separate check.

`context_fold_relevance` is an unimplemented shadow-mode configuration example: no `PreCompact` handler is wired, and it does not fold context. The template's evaluator supports behavioral tasks supplied by each adopting project; no application-specific task set is included.

## Copilot hooks

`.github/hooks/decision-gates.json` configures the Copilot runtime used by Copilot CLI and current VS Code Copilot sessions. Commands require `uv` on PATH and run from the repository root.

| Event | Behavior |
| :--- | :--- |
| `userPromptTransformed` | Adds matching specialist pointers while retaining the runtime's prompt context. |
| `preToolUse` | Returns Copilot's native denial for restricted credential paths. |
| `agentStop` | Checks the latest assistant response in the session's JSONL transcript and can request continuation. |

Start a new session in this repository. In VS Code, select the Copilot session target and inspect **Customizations > Hooks**. Copilot also reads `.claude/settings.json`; its commands skip Copilot compatibility callbacks so the native hooks run once. Ordinary Claude callbacks keep using the shared runner.

Hooks inherit the launching process's environment. `.env` is ignored and is not loaded automatically. To load it for a Copilot CLI session, run:

```sh
rtk proxy uv run --no-project --env-file .env copilot
```

Without classifier credentials, local keyword routing and deterministic rules remain available. `.env.example` stays tracked. See [the Copilot hook contract](.context/subsystems/copilot-hooks.md) and [GitHub's hook reference](https://docs.github.com/en/copilot/reference/hooks-reference) for protocol details and transcript limits. Direct command tests verify adapter behavior; confirm event execution in the intended trusted Copilot session before relying on live enforcement.
