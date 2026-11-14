#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Translate native Copilot hook events to the shared decision-gate policy."""
from __future__ import annotations

import argparse
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import sys
from typing import Any, Callable

import run_gate


MAX_TRANSCRIPT_BYTES = 1024 * 1024
CONTEXT_START = "<harness_specialist_context>"
CONTEXT_END = "</harness_specialist_context>"


def _evaluate(handler: Callable[..., int], payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> dict[str, Any]:
    output = StringIO()
    with redirect_stdout(output):
        handler(payload, cfg, trace_path)
    raw = output.getvalue().strip()
    return json.loads(raw) if raw else {}


def handle_prompt(payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> dict[str, Any]:
    prompt = payload.get("prompt")
    transformed = payload.get("transformedPrompt")
    if not isinstance(prompt, str) or not isinstance(transformed, str):
        raise ValueError("prompt and transformedPrompt must be strings")
    if CONTEXT_START in transformed:
        return {}
    result = _evaluate(run_gate.handle_user_prompt_submit, {"prompt": prompt}, cfg, trace_path)
    context = result.get("hookSpecificOutput", {}).get("additionalContext", "")
    if not context:
        return {}
    # Append-only: injecting above the existing prompt would invalidate the provider's cached prefix.
    return {"modifiedTransformedPrompt": f"{transformed}\n\n{CONTEXT_START}\n{context}\n{CONTEXT_END}"}


def handle_tool(payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> dict[str, Any]:
    if not isinstance(payload.get("toolName"), str) or "toolArgs" not in payload:
        raise ValueError("toolName and toolArgs are required")
    normalized = {"tool_name": payload["toolName"], "tool_input": payload["toolArgs"]}
    result = _evaluate(run_gate.handle_pre_tool_use, normalized, cfg, trace_path)
    if result.get("decision") == "block":
        return {"permissionDecision": "deny", "permissionDecisionReason": result["reason"]}
    return {}


def _transcript_lines(transcript_path: str) -> list[str]:
    with Path(transcript_path).open("rb") as stream:
        stream.seek(0, 2)
        offset = max(0, stream.tell() - MAX_TRANSCRIPT_BYTES)
        stream.seek(offset)
        tail = stream.read(MAX_TRANSCRIPT_BYTES)
    if offset:
        tail = tail.partition(b"\n")[2]  # Discard a potentially partial record.
    return tail.decode("utf-8", errors="replace").splitlines()


def _event(line: str) -> dict[str, Any]:
    try:
        value = json.loads(line)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def last_assistant_message(transcript_path: str) -> str:
    for line in reversed(_transcript_lines(transcript_path)):
        event = _event(line)
        if event.get("agentId"):
            continue
        if event.get("type") == "user.message":
            return ""
        if event.get("type") == "assistant.message":
            data = event.get("data", {})
            if not isinstance(data, dict) or data.get("toolRequests"):
                return ""
            content = data.get("content", "")
            return content if isinstance(content, str) else ""
    return ""


def handle_stop(payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> dict[str, Any]:
    if payload.get("stop_hook_active"):
        return {}
    transcript_path = payload.get("transcriptPath")
    if not isinstance(transcript_path, str) or not transcript_path:
        raise ValueError("transcriptPath must be a non-empty string")
    try:
        message = last_assistant_message(transcript_path)
    except (OSError, ValueError):
        message = ""
    if not message:
        run_gate.log_gate_event(trace_path, {"client": "copilot", "hook": "agentStop", "status": "no_assistant_message"})
        return {}
    return _evaluate(run_gate.handle_stop_gate, {"last_assistant_message": message}, cfg, trace_path)


def dispatch(hook: str, payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> dict[str, Any]:
    handlers = {"userPromptTransformed": handle_prompt, "preToolUse": handle_tool, "agentStop": handle_stop}
    return handlers[hook](payload, cfg, trace_path)


def main() -> int:
    parser = argparse.ArgumentParser(description="Run a native Copilot decision gate")
    parser.add_argument("--hook", required=True, choices=["userPromptTransformed", "preToolUse", "agentStop"])
    args = parser.parse_args()
    cfg = run_gate.load_configuration()
    trace_path = run_gate.ROOT / cfg.get("trace_log", str(run_gate.DEFAULT_TRACE_LOG.relative_to(run_gate.ROOT)))
    try:
        payload = json.loads(sys.stdin.read())
        if not isinstance(payload, dict):
            raise ValueError("Expected an event object")
        result = dispatch(args.hook, payload, cfg, trace_path)
    except Exception as exc:
        run_gate.log_gate_event(trace_path, {"client": "copilot", "hook": args.hook, "error_type": type(exc).__name__})
        print("Copilot hook failed; check the local decision-gate trace.", file=sys.stderr)
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
