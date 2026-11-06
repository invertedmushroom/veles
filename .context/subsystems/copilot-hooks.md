# Copilot hook adapter
@META subsystem=copilot-hooks | globs=[".github/hooks/**",".harness/gates/copilot_gate.py",".claude/settings.json"] | specialist=".harness/specialists/grounded-prm-debugger.md"

`.github/hooks/decision-gates.json` invokes `copilot_gate.py`, which reuses shared policy.

| Event | Runtime seam |
| :--- | :--- |
| userPromptTransformed | Preserve runtime context; append pointers via `modifiedTransformedPrompt` |
| preToolUse | Normalize `toolName`/`toolArgs`; return native permission decision/reason |
| agentStop | Read a bounded transcript tail and evaluate the latest root assistant message |

Timestamped compatibility callbacks from inherited Claude settings are skipped;
ordinary Claude callbacks still dispatch. Missing transcript data yields no stop
decision, and loop protection prevents repeated continuation.

The shared-adapter decision is recorded as DL-0004 in Veles's design lore.
`tests/test_copilot_hooks.py` now runs in Veles and covers prompt preservation,
native denials, bounded transcripts, loop protection, and duplicate suppression.
Run `rtk proxy uv run --locked python -m unittest discover -s tests -p test_copilot_hooks.py -v`.
Confirm discovery and event execution in the intended trusted Copilot session.

References: [hook protocol](https://docs.github.com/en/copilot/reference/hooks-reference),
[transcript events](https://github.com/github/copilot-sdk/blob/main/docs/features/streaming-events.md).
