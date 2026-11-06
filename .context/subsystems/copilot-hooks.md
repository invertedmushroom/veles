# Copilot Hook Contract
@META subsystem=copilot-hooks | globs=[".github/hooks/**", ".harness/gates/**", ".claude/settings.json"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Configuration and seam

- `.github/hooks/decision-gates.json`: version 1 native command hooks for the Copilot runtime.
- `.harness/gates/copilot_gate.py`: JSON input/output adapter; reuses policy handlers in `run_gate.py`.
- `userPromptTransformed`: classify `prompt`, append matching specialist pointers to `transformedPrompt`, return `modifiedTransformedPrompt`.
- `preToolUse`: normalize `toolName` and `toolArgs`; return top-level `permissionDecision` and `permissionDecisionReason` for a denial.
- `agentStop`: read the latest root `assistant.message` text from the bounded JSONL transcript tail; reuse the stop policy and preserve `stop_hook_active` loop protection.
- Copilot also discovers `.claude/settings.json`. Its commands opt into suppressing Copilot's timestamped PascalCase compatibility callbacks; the native configuration owns those events.

## Decisions (DL-0002)

| Decision | Benefit | Sensitivity or boundary |
| :--- | :--- | :--- |
| Separate client adapter with shared policy handlers. | Preserves one classification and policy implementation. | Each client needs fixtures for its actual input and output fields. |
| Route at `userPromptTransformed`. | Command-hook output reaches the model and retains runtime-generated context. | `userPromptSubmitted` command output is ignored by Copilot. |
| Read a bounded transcript tail for `agentStop`. | Supports the documented transcript-path input without reading an unbounded session. | Missing, malformed, or oversized records produce no stop decision; record only the failure category. |
| Suppress Copilot compatibility callbacks from Claude settings. | Avoids executing both native and compatibility hooks for the same event. | Copilot compatibility payloads include `hook_event_name` and `timestamp`; ordinary Claude callbacks keep their existing behavior. |

## Verification

- Run `rtk proxy python -m unittest discover -s tests -v` for native payload translation, prompt preservation, denial decisions, transcript stop behavior, and duplicate suppression.
- Exercise each configured command with synthetic stdin JSON and no provider credentials. JSON stdout must contain exactly one response object.
- Start a new trusted Copilot session and inspect its Hooks view to verify host discovery and event execution; direct command fixtures alone do not prove live host enforcement.

References: [Copilot hooks](https://docs.github.com/en/copilot/reference/hooks-reference), [session event shapes](https://github.com/github/copilot-sdk/blob/main/docs/features/streaming-events.md).
