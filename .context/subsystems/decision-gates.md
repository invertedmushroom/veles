# Decision Gates: Imported Template and Known Issues
@META subsystem=decision-gates | globs=[".harness/gates/**", ".claude/settings.json", ".github/hooks/**"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Source and scope

- The runner, configuration, and Claude hooks originated in the imported template additions. The extracted files are now maintained as repository code.
- `prompt_skill_router` targets the debugger, architect, solver, review tribunal, and ast-grep guide under `.harness/`.
- Provider defaults and the JSON `$schema` use plain HTTPS URLs. Environment URL overrides remain supported. OpenAI requests follow the documented Decisions API `questions`/`answers` contract; predicates share one request and map results by name. Tests use mocked responses; live provider access remains unverified.
- `prepare_and_eval.py --check-only` rejects invalid or missing injection targets without writing evaluation traces or updating the Pareto frontier.
- `.github/hooks/decision-gates.json` invokes the native Copilot adapter. It preserves transformed prompt context, translates tool denials, and reads a bounded transcript tail for stop checks. See `copilot-hooks.md`.
- Quoted and Windows-style credential paths are recognized by the shared deterministic guard; the previous serialized-JSON `.env` miss is fixed.

## Offline routing and provider boundaries

| Trigger | Behavior and cause | Verification |
| :--- | :--- | :--- |
| Representative debugging, architecture, implementation, review, or AST requests without credentials | Explicit `keywords` use case-insensitive word boundaries; any matching configured keyword yields a deterministic score of `1.0`. Custom conditions without keywords retain description-overlap scoring. | `tests/test_decision_routing.py` checks short prompts, multiple matches, and unrelated substrings. Heuristics do not understand negation. |
| OpenAI classification | Typed choice questions return `choice`, a probability array, and separate confidence; predicate questions return named probabilities. Refusals or missing answers carry no routing confidence. | Mocked protocol tests cover batching, refusal, unknown names, secret-value redaction, malformed replies, invalid probabilities, and provider errors. |
| Provider unavailable or malformed reply | Prompt and stop handlers log the error and allow continuation. The deterministic pre-tool guard requires no provider. | Provider-failure and adapter regressions; live account/network behavior is a separate check. |

## Configuration limits

- `PreCompact` is accepted as a CLI hook value but has no handler, and `.claude/settings.json` does not configure it.
- Live provider calls and client enforcement have not been validated. A runner's emitted JSON alone does not demonstrate host enforcement. Codex hook discovery requires a trusted project and hook review; see [the official hook reference](https://learn.chatgpt.com/docs/hooks).

## Validation

- Python syntax and both JSON files parse successfully. All five configured injection targets exist under `.harness/`.
- Local stop checks pass for an announced next step, a question, a completed report without provider credentials, and shadow-mode logging.
- Ordinary-file tool use and credential-path denial pass. The remaining offline routing limitation is recorded above.
- Copilot-specific regressions cover prompt preservation, native denial output, JSONL stop checks, loop protection, and suppression of compatibility callbacks loaded from Claude settings.
- Static architecture checks and the regression suite pass. Tests use temporary repository copies and mocked provider responses, including verification that default evaluation still records its trace and frontier.
