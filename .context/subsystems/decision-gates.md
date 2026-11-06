# Veles decision gates
@META subsystem=decision-gates | globs=[".harness/gates/**",".claude/settings.json",".codex/hooks.json",".github/hooks/**"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Routing

The shared configuration routes browser work, debugging, architecture,
implementation, review, and AST tooling to `.harness/`.
Offline keyword matches use case-insensitive word boundaries and score `1.0`;
custom conditions without keywords retain description-overlap scoring.
These heuristics do not interpret negation or provide calibrated confidence.

MCP browser recommendation reads the same condition's keywords. Browser matches
take precedence in its single recommendation; prompt injection can combine roles.
Domain reference is discovered under `.context/subsystems/`.

## Policy and clients

- Active prompt routing appends specialist pointers.
- Pre-tool checks locally deny restricted credential paths.
- Stop checks detect announced unexecuted work and guard against repeated loops.
- Jev credentials take precedence; OpenAI classification uses typed Decisions questions/answers. Provider errors allow continuation with a local trace.
- Codex/Claude share the runner; Copilot uses a [native adapter](copilot-hooks.md).
- Hook environment variables are inherited, not automatically loaded from local files.
- Context-fold/PreCompact configuration has no implemented handler.
- Direct command checks do not establish client discovery or enforcement.

## Project coverage

```sh
rtk proxy python -m unittest discover -s tests -v
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
```

Five Python tests cover browser/unrelated prompts, combined debugging, injection,
and required specialist/reference registration. A sixth test verifies isolated
preparation of the browser skill's local evaluation suite. Live MCP lookup was
checked during integration. The skill's explicitly invoked synthetic benchmarks
are separate from application coverage; provider regressions remain in the template.
