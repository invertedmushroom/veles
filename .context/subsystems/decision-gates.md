# Veles decision gates
@META subsystem=decision-gates | globs=[".harness/gates/**",".claude/settings.json",".codex/hooks.json",".github/hooks/**",".agents/hooks.json"] | specialist=".harness/specialists/grounded-prm-debugger.md"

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
- Google workspace hooks use the [Antigravity adapter](antigravity-hooks.md), with transient invocation context, native tool decisions, and at most one stop continuation per observed user turn.
- Hook environment variables are inherited, not automatically loaded from local files.
- Context-fold/PreCompact configuration has no implemented handler.
- Direct command checks do not establish client discovery or enforcement.

## Project coverage

```sh
rtk proxy python -m unittest discover -s tests -v
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
```

All 73 Python tests pass in Veles after importing the template regressions. They
cover browser routing/evaluation preparation, Copilot and Google native adapters,
mocked provider protocols, MCP configuration parity, and static validation.
The skill's explicitly invoked synthetic benchmarks remain separate from
application coverage. Live provider access and client hook enforcement require
verification in the intended client session.
