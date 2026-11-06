# Veles development tooling
@META subsystem=tooling | globs=[".mcp.json",".codex/**",".agents/**","pyproject.toml","uv.lock",".harness/tools/**"] | specialist=".harness/tools/ast-grep.md"

## Ownership

- Constitution mirrors: byte-identical Tier 1 entry points.
- `.harness/`: Tier 2 specialists, procedures, and gate implementation.
- `.context/`: Veles plan, contracts, decisions, conditional reference, troubleshooting.
- `tests/test_browser_skill.py`: five routing/registration checks and one isolated skill-evaluation preparation check.
- `tests/test_copilot_hooks.py`, `test_antigravity_hooks.py`, `test_decision_routing.py`, and `test_template_validation.py`: shared client, provider, routing, and static-validation regressions, now included in Veles's own suite.
- `.autoresearch/prepare_and_eval.py --check-only`: required-file, mirror, and injection-path validation without evaluation writes.
- `pyproject.toml` and `uv.lock`: non-package Python tooling with committed resolution; use `uv sync --locked`. There is no TypeScript build yet. MCP script dependencies remain declared inline and resolved separately.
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

`.agents/mcp_config.json` registers the same definitions under `harness-` names;
`.agents/hooks.json` calls the Google adapter for invocation, tool, and stop events.
Open the Veles root in the intended Google client. See
[Google hooks](antigravity-hooks.md), [decision gates](decision-gates.md), and
[Copilot hooks](copilot-hooks.md).
Verify discovery and live enforcement in the intended client session.

## Synchronizing with the template

Keep shared adapters, configurations, and their regression tests together. Veles
requires `browser-kernel.md` and `execution-protocol.md` in its local evaluator;
the generic template does not. Blank subsystem scaffolds stay in the template.
Preserve the Veles plan, application contracts, source, tests, and decisions.
The template's Copilot/Google decisions DL-0002/DL-0003 are imported here as
DL-0004/DL-0005 because Veles already uses the original IDs for application design.

## Graph workflow and checks

Request minimal context with the explicit root. Refresh a missing/stale graph;
copied databases retain old paths. Use targeted relationship/impact queries and
confirm against source and tests. New untracked files may be absent from the graph.

RTK prefixes shell commands; `rtk proxy` preserves full output. Load
`.harness/tools/ast-grep.md` for structural work.

```sh
rtk proxy uv sync --locked
rtk proxy uvx --from code-review-graph==2.3.9 code-review-graph build --repo .
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
rtk proxy python -m unittest discover -s tests -v
```
