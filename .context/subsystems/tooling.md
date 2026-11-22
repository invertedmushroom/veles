# Development tooling
@META subsystem=tooling | globs=[".mcp.json",".codex/**",".agents/**",".claude/**",".github/hooks/**",".harness/gates/**","pyproject.toml","uv.lock",".vscode/**",".harness/tools/**"] | specialist=".harness/tools/ast-grep.md"

## Ownership

- `CONSTITUTION.md`, `AGENTS.md`, and `CLAUDE.md` are byte-identical Tier 1 entry points.
- `.harness/` holds specialist procedures, hooks, and shared Tier-3 slicing (`context_query.py`).
- `.context/plan.md` holds the current objective, frontier, and verification gaps.
- `.context/architecture.l1-l3.md` and `.context/subsystems/*.md` describe actual project seams and invariants.
- `.context/design-lore-taxonomy.json` holds accepted trade-off decisions (valid as an empty JSON list `[]` initially).
- `.context/symptom-cause-fix.md` holds reproducible troubleshooting rows (valid as an empty table initially).
- Local credentials, `.venv/`, `.code-review-graph/`, and `.autoresearch/traces/` are ignored runtime artifacts.

## Environment and MCP

`pyproject.toml` uses `package = false` for harness scripts; `uv.lock` pins its environment (`uv sync --locked`). Standalone MCP servers resolve their inline dependencies separately via `uv` / `uvx`.

- `.mcp.json` and `.codex/config.toml` launch `code-review-graph==2.3.9` and `codified-context-tier3` (`uv run .context/mcp_context_server.py`).
- `.agents/mcp_config.json` registers the same servers under `harness-` names for Google Antigravity.
- Open clients at the repository root so relative launch paths resolve cleanly.
- `codified-context-tier3` delegates to `.harness/gates/context_query.py` for subsystem listing, section/row-sliced search, specialist routing, tokenized DesignLore lookup, and one-call `get_context_for_change(file_paths, query)` retrieval with POSIX relative paths and read-only MCP tool annotations.

## Hooks and domain packs

- Prompt routing (`UserPromptSubmit`) appends matching specialist pointers and compact `.context/symptom-cause-fix.md` / `design-lore-taxonomy.json` pointers when prompts name concrete file paths or error/decision tokens (`ERR_*`, `DL-*`).
- Pre-tool policy blocks access to restricted credential paths; Stop policy guards announced unexecuted work.
- Optional domain packs live in `.harness/gates/decision-gates.json`, `.harness/specialists/`, and `.context/references/<pack>/`. To remove an unused pack, remove its condition entry first, then delete its unshared specialist/reference files and verify with `--check-only`.

## Graph, structural search, and verification

- Build/refresh `code-review-graph` per checkout (`uvx --from code-review-graph==2.3.9 code-review-graph build|update --repo .`).
- Prefix shell commands with `rtk` (`rtk proxy <cmd>` for complete output or unsupported subcommands).
- Load `.harness/tools/ast-grep.md` for structural code searches/codemods and `.harness/tools/windows-shell.md` for Windows shell/quoting issues.
- Validate harness integrity with:

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
```
