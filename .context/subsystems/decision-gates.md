# Decision gates
@META subsystem=decision-gates | globs=[".harness/gates/**",".claude/settings.json",".codex/hooks.json",".github/hooks/**",".agents/hooks.json"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Routing

The shared configuration routes browser work, debugging, architecture,
implementation, review, and structural search to `.harness/`. Offline conditions
with explicit keywords use case-insensitive word boundaries and score `1.0` on
any match. Custom conditions without keywords use description-overlap scoring.
These heuristics do not interpret negation or provide calibrated confidence.

MCP browser recommendations read the same condition's keywords. Browser matches
precede generic roles in a single recommendation; prompt injection can combine
roles. Domain contracts are discovered under `.context/subsystems/`.

## Policy and client seams

- Prompt routing appends applicable specialist pointers.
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
denials visible. `PreCompact` has no implemented handler; its configuration is a
shadow-mode example. Automated protocol checks do not establish live client hook
discovery, enforcement, or provider account access.

Run `rtk proxy uv run --locked python -m unittest discover -s tests -v` for routing,
provider, client-adapter, and static-validation regressions. Tests use temporary
workspaces and mocked provider replies. Run specialist evaluations separately
from application tests.
