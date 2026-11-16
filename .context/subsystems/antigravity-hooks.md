# Antigravity workspace contract
@META subsystem=antigravity-hooks | globs=[".agents/**",".harness/gates/antigravity_gate.py"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Configuration

Open the repository root as the Google workspace. `.agents/hooks.json` registers
native hook commands; `.agents/mcp_config.json` registers both harness MCP servers.
Existing `AGENTS.md` supplies the project rules. Workspace MCP names use `harness-`
prefixes to reduce global-name collisions; launch definitions match `.mcp.json`
and inherit the checkout's working directory.

## Hook command launch boundary

Live Windows clients parse hook command strings with their own splitter, not a
documented `cmd /c` + `EscapeArg` pipeline: a quoted `python -c` polyglot that
passed local `cmd /c` fixtures reached the live client's Python with its double
quotes stripped and failed as a `SyntaxError`, blocking every tool call. Hook
commands therefore contain no quotes, semicolons, or other shell-special
characters: each invokes
`uv run --no-project python .harness/gates/antigravity_gate.py --hook <Event>`
with the native event on stdin.

The config-relative script path reflects the observed live launch directory:
the Windows client spawns hook commands with the hook configuration directory
(`.agents/`) as the working directory, so each command resolves
`../.harness/gates/antigravity_gate.py` from there (validated live after a
root-relative path failed to spawn). Launching from any other directory fails
fast with uv's spawn error naming the unresolved path. The layout test
rejects any shell-special character in a hook command; launcher fixtures run
the configured commands from the config directory of a workspace copy with
spaces in its path, including through `cmd /c` on Windows. Direct fixtures
still do not establish live client parsing or launch directory; verify in the
intended client after any command change.

## Adapter seams

- `PreInvocation`: route `lastUserInput` (defaulting omitted input to `""`); return specialist pointers in `injectSteps[].ephemeralMessage`.
- `PreToolUse`: normalize `toolCall.name` and `toolCall.args`; return `deny` for a policy block or `allow` to retain normal client permission checks.
- `Stop`: inspect only a fully idle, normal model stop (`model_stop` or `NO_TOOL_CALL`); return `continue` when shared stop policy detects pending work and the turn has not already continued.

The transcript reader consumes a bounded JSONL tail. It recognizes uppercase
`type`, `source`, `status`, and `step_index`, with response text in `content`.
Completed `GENERIC` or `PLANNER_RESPONSE` / `MODEL` records are eligible. Tool output, thinking, running
records, and earlier user turns are excluded. This log layout is a compatibility
boundary rather than a documented stable API: missing or unrecognized transcripts
allow stopping and log only a metadata status.

## Continuation and storage

Conversation-scoped state under the ignored trace directory stores a prompt hash
and native user-step index. Prompt and response text are not stored there. Each
observed user turn may request continuation once; state is written atomically
before returning `continue`. A new user step resets the guard even for an identical
prompt. A bounded tail that loses the user step does not reset an existing matching token.

Missing conversation identity or unwritable state prevents continuation.
Background activity, errors, and step-limit stops bypass text classification.
Transient context is evaluated per invocation and can call a configured classifier.

## Verification

- Run `rtk proxy uv run --locked python -m unittest discover -s tests -p test_antigravity_hooks.py -v`.
- Exercise all three configured commands with synthetic native events and no provider credentials from the workspace root, including a copied workspace with spaces in its path.
- Initialize both workspace MCP entries; verify graph statistics and context routing from the intended checkout.
- Reopen the intended Google client and inspect its hooks and MCP registrations; CLI users can use `/hooks` and `/mcp`.

Direct command and protocol fixtures do not establish live client enforcement.
Record any client-specific observations in that project's current verification
notes, including the client version and scope of the check.

References: [Google hooks](https://antigravity.google/docs/hooks),
[Google MCP](https://antigravity.google/docs/mcp), [project rules](https://antigravity.google/docs/rules).
