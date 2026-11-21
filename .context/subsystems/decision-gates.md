# Decision gates
@META subsystem=decision-gates | globs=[".harness/gates/**",".claude/settings.json",".codex/hooks.json",".github/hooks/**",".agents/hooks.json"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Routing

The shared registry in `.harness/gates/decision-gates.json` defines core role and
optional domain conditions. `.harness/gates/routing.py` supplies one deterministic
keyword/glob matcher to prompt routing and MCP recommendation. It contains no
domain names or application path assumptions.

Globs match slash-normalized, case-folded path tokens using Python `fnmatch`.
A leading `**/` may also match zero directories: `**/sw.*` matches both `sw.js`
and `public/sw.js`. Other pattern behavior retains `fnmatch` semantics; this is
not a full gitignore matcher.

Explicit keyword or glob matches score `1.0` offline. Custom prompt conditions
without either retain description-overlap scoring. These heuristics do not
interpret negation or provide calibrated confidence. MCP uses registered priority
and configuration order to choose one matching role, or the registered fallback;
prompt injection can combine roles. Provider-backed classification keeps its
existing typed question/answer contract.

Each registration names its specialist, primary `cold_memory`, and supporting
`references`. Validation checks those files dynamically, rejects escaping paths,
and hashes registered content. Missing files and directory references fail static
checks; context lookup skips non-files. MCP can
still search actual contracts and offer the core solver when registry loading
fails. Reference manuals are searchable when registered and are excluded from
`list_subsystems`; evaluation bundles remain explicitly invoked.

## Policy and client seams

- Prompt routing appends applicable specialist pointers and, when a prompt names concrete file paths or error/decision tokens (`ERR_*`, `DL-*`), compact `.context/symptom-cause-fix.md` and `design-lore-taxonomy.json` pointers via `.harness/gates/context_query.py` (with a Tier-3 `get_context_for_change` pull hint).
- Pre-tool policy locally checks argument text for restricted credential paths.
- Stop policy detects announced unexecuted work and guards repeated continuation.
- Codex and Claude use the shared runner; Copilot and Google use native adapters.
- Jev credentials take precedence. OpenAI classification uses typed Decisions questions/answers; provider failures allow continuation with a local trace.
- Hook processes inherit environment variables from the launching client.

See [Copilot](copilot-hooks.md) and [Google](antigravity-hooks.md) for their native
fields, transcript handling, and continuation guards.

## Limits and verification

Argument-text matching can deny a command that merely mentions a protected
filename, including an exclusion pattern. Use targeted permitted reads and keep
denials visible. `PreCompact` scoring is implemented in the shared runner and
covered by routing tests, but the gate stays registered in shadow mode and only
clients that deliver the event invoke it. Automated protocol checks do not establish live client hook
discovery, enforcement, or provider account access.

Run `rtk proxy uv run --locked python -m unittest discover -s tests -v` for routing,
provider, client-adapter, and static-validation regressions. Tests use temporary
workspaces and mocked provider replies. Run specialist evaluations separately
from application tests.
