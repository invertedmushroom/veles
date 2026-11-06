# Antigravity Workspace Contract
@META subsystem=antigravity-hooks | globs=[".agents/**", ".harness/gates/antigravity_gate.py"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Workspace configuration

- Antigravity App, IDE, and CLI discover `.agents/hooks.json` and `.agents/mcp_config.json` in the opened workspace.
- Existing root `AGENTS.md` supplies the constitution; no additional mirror is required.
- Workspace MCP names use `harness-` prefixes. The installed global configuration already defines `code-review-graph`; global definitions remain independent.
- MCP command/argument definitions match `.mcp.json`, with no working-directory override. Open the checkout root as the workspace.

## Adapter seam

- `PreInvocation`: translate `lastUserInput` into shared prompt routing, return specialist pointers through `injectSteps[].ephemeralMessage`.
- `PreToolUse`: translate `toolCall.name` and `toolCall.args`; return `decision: deny` for a policy block, otherwise `decision: allow`. Allow delegates to normal client permissions; the adapter never returns automatic approval.
- `Stop`: inspect only an idle, normal model stop. Classify the latest completed model response and translate a policy block to `decision: continue`.
- Stop transcripts use a bounded JSONL tail. App 2.29 and installed IDE logs were inspected for structural metadata only: native records use uppercase `type`, `source`, `status`, and `step_index`, with response text in `content`. Completed `GENERIC` / `MODEL` records are eligible; tool output, thinking, running records, and earlier user turns are excluded.
- Missing or unrecognized transcripts allow stopping and record a metadata-only status. The raw log format is not a documented stable API; live host validation remains separate from fixtures.

## Continuation and storage boundaries

- A conversation-scoped file under the configured ignored trace directory stores only a prompt hash and native user-step index, never prompt or response text.
- Each turn may request continuation once; state is written atomically before returning `continue`. A new explicit user step resets the guard even for an identical prompt. If a bounded tail loses the user step, an existing matching prompt hash conservatively remains continued.
- Missing conversation identity or unwritable continuation state prevents a continuation request. Background activity, error termination, and step-limit termination do not trigger the stop classifier.

## Decisions (DL-0005)

| Choice | Benefit | Boundary |
| :--- | :--- | :--- |
| Separate adapter, shared policy. | Existing routing and provider behavior stays common across clients. | Google event fields and output shapes require their own fixtures. |
| Transient context on each model invocation. | Routing remains available as the agent works without rewriting the user's prompt. | A configured classifier can be called on each invocation. |
| Prefixed project MCP names. | Avoids collision with already-running global servers. | Names differ from other clients; tests compare the server definitions after removing the prefix. |
| Bounded native transcript parsing and atomic continuation token. | Avoids stale messages and repeated continuation requests. | Unknown log formats skip text-based stop classification. |

## Verification

- `rtk proxy uv run python -m unittest discover -s tests -p test_antigravity_hooks.py -v`
- Exercise all three configured commands with synthetic native events and no provider credentials.
- Initialize both project MCP entries and call graph statistics and context routing.
- In the intended Google client, reopen the workspace and inspect Customizations > Hooks; CLI users can use `/hooks` and `/mcp`.

## Local client observation

- Antigravity App executable reports `2.29.0`; the separate installed `agy.exe` reports `1.5.2` and supports interactive, `--print`, and ACP modes.
- The CLI binary is present under `%LOCALAPPDATA%/agy/bin` even when this shell cannot resolve `agy` through PATH. Installing or launching the GUI does not require this template to modify global shell settings.
- In CLI 1.5.2, `agy mcp list` reports the existing global servers and does not enumerate the workspace entries. It is not the workspace-discovery oracle. ACP initialization and a new repository-root session succeed without sending a model prompt; that response does not expose individual MCP or hook registrations.
- Both workspace MCP commands initialize directly over stdio and return their expected tool sets. All three hook commands pass native-event fixtures, and all 20 Google adapter tests pass. Confirm live hook execution in the intended GUI/CLI session separately.

References: [Google hooks](https://antigravity.google/docs/hooks), [Google MCP](https://antigravity.google/docs/mcp), [project rules](https://antigravity.google/docs/rules).
