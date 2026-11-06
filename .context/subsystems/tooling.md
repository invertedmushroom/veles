# Veles development tooling
@META subsystem=tooling | globs=[".mcp.json",".codex/**","pyproject.toml",".harness/tools/**"] | specialist=".harness/tools/ast-grep.md"

## Ownership

- Constitution mirrors: byte-identical Tier 1 entry points.
- `.harness/`: Tier 2 specialists, procedures, and gate implementation.
- `.context/`: Veles plan, contracts, decisions, conditional reference, troubleshooting.
- `tests/test_browser_skill.py`: five routing/registration checks and one isolated skill-evaluation preparation check.
- `.autoresearch/prepare_and_eval.py --check-only`: required-file, mirror, and injection-path validation without evaluation writes.
- `pyproject.toml`: non-package Python tooling; no TypeScript build or committed uv lockfile.
- `.vscode/settings.json`: checkout-local virtual-environment preference; create one with `uv sync` if needed.
- Graphs, environments, traces, and local credentials are ignored runtime artifacts.

Skill instructions, references, and evaluations form one logical bundle across
tiers. The browser specialist's supporting suite lives in
`.context/evals/typescript-browser-apps/` and is linked from its Tier 2 entry point.
It runs explicitly in temporary workspaces. Normal MCP context lookup searches
subsystem pages, architecture, and operational notes, not this evaluation folder.
Blank authoring scaffolds remain in the separate template.

## MCP and hooks

`.mcp.json` and `.codex/config.toml` launch the same servers. Open the client at the
Veles root and inherit its working directory; `cwd = ".."` previously broke discovery.
The graph runner is pinned to `code-review-graph==2.3.9`. The context script declares
`mcp>=1.0.0,<2` inline for uv and supplies subsystem, context, specialist, and lore lookup.
Browser recommendation shares prompt-router keywords.

See [decision gates](decision-gates.md) and [Copilot hooks](copilot-hooks.md).
Verify discovery and live enforcement in the intended client session.

## Graph workflow and checks

Request minimal context with the explicit root. Refresh a missing/stale graph;
copied databases retain old paths. Use targeted relationship/impact queries and
confirm against source and tests. New untracked files may be absent from the graph.

RTK prefixes shell commands; `rtk proxy` preserves full output. Load
`.harness/tools/ast-grep.md` for structural work.

```sh
rtk proxy uvx --from code-review-graph==2.3.9 code-review-graph build --repo .
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
rtk proxy python -m unittest discover -s tests -v
```
