# Copilot hook contract
@META subsystem=copilot-hooks | globs=[".github/hooks/**",".harness/gates/copilot_gate.py",".claude/settings.json"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Configuration and protocol

`.github/hooks/decision-gates.json` invokes `copilot_gate.py`, which reuses shared policy.

| Event | Native seam |
| :--- | :--- |
| userPromptTransformed | Classify `prompt`, preserve `transformedPrompt`, append pointers through `modifiedTransformedPrompt` |
| preToolUse | Normalize `toolName`/`toolArgs`; deny through `permissionDecision` and `permissionDecisionReason` |
| agentStop | Evaluate the latest root assistant message from a bounded JSONL transcript tail |

Prompt routing uses `userPromptTransformed` because command output from
`userPromptSubmitted` is ignored. Missing or unusable transcripts yield no stop
decision. `stop_hook_active` guards repeated continuation.

Copilot also discovers inherited Claude settings. Their commands skip timestamped
PascalCase compatibility callbacks to avoid duplicate gate calls; ordinary Claude
callbacks still dispatch. Keep adapter fields and compatibility detection covered
by their respective fixtures.

## Verification

Run `rtk proxy uv run --locked python -m unittest discover -s tests -p test_copilot_hooks.py -v`.
Fixtures cover prompt preservation, native denials, bounded transcripts, loop
protection, and duplicate suppression. Confirm discovery and event execution in
the intended trusted Copilot session; direct commands do not establish host enforcement.

References: [hook protocol](https://docs.github.com/en/copilot/reference/hooks-reference),
[transcript events](https://github.com/github/copilot-sdk/blob/main/docs/features/streaming-events.md).
