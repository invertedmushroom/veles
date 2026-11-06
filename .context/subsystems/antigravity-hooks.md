# Antigravity workspace contract
@META subsystem=antigravity-hooks | globs=[".agents/**",".harness/gates/antigravity_gate.py"] | specialist=".harness/specialists/grounded-prm-debugger.md"

## Configuration

Open the repository root as the Google workspace. `.agents/hooks.json` registers
native hook commands; `.agents/mcp_config.json` registers both harness MCP servers.
Existing `AGENTS.md` supplies the project rules. Workspace MCP names use `harness-`
prefixes to reduce global-name collisions; launch definitions match `.mcp.json`
and inherit the checkout's working directory.

## Hook command launch boundary

Hook processes must not assume their initial directory is the repository root.
Each command uses `uv run --no-project python -c` to invoke an explicit interpreter
and find the nearest ancestor containing `.agents/hooks.json`. It resolves the
adapter from that workspace, adds the adapter directory to Python's import path,
and runs it with the native event still on stdin. This supports launches from
the root, `.agents`, or nested directories, including workspace paths with spaces.
Missing workspace registration produces an explicit launch error.

Because Antigravity executes hook commands via `cmd /c` on Windows (which applies
`EscapeArg` quote escaping before `CommandLineToArgvW` splits arguments) and `sh -c`
on Unix, the `-c` bootstrap expression must contain no literal spaces and use a
hybrid quote wrapper (`'"\''"";...;#'`) that parses as a single valid Python snippet
under both `cmd /c` and POSIX `sh -c`.

`uv run .harness/gates/antigravity_gate.py` can report `Failed to spawn` with
Windows error 3 when launched outside the root. Adding `python` alone still leaves
the relative script path unresolved. Regression fixtures exercise the configured
launchers from each supported directory; adapter-only tests cannot catch this seam.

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
- Exercise all three configured commands with synthetic native events and no provider credentials from the root, `.agents`, and a nested directory; include a copied workspace with spaces in its path.
- Initialize both workspace MCP entries; verify graph statistics and context routing from the intended checkout.
- Reopen the intended Google client and inspect its hooks and MCP registrations; CLI users can use `/hooks` and `/mcp`.

Direct command and protocol fixtures do not establish live client enforcement.
Record any client-specific observations in that project's current verification
notes, including the client version and scope of the check.

References: [Google hooks](https://antigravity.google/docs/hooks),
[Google MCP](https://antigravity.google/docs/mcp), [project rules](https://antigravity.google/docs/rules).
