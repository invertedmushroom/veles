#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Translate Google Antigravity workspace hooks to the shared gate policy."""
from __future__ import annotations

import argparse
from contextlib import redirect_stdout
import hashlib
from io import StringIO
import json
from pathlib import Path
import sys
import tempfile
from typing import Any, Callable

import run_gate


MAX_TRANSCRIPT_BYTES = 1024 * 1024


def _evaluate(handler: Callable[..., int], payload: dict[str, Any], cfg: dict[str, Any], trace: Path) -> dict[str, Any]:
    output = StringIO()
    with redirect_stdout(output):
        handler(payload, cfg, trace)
    raw = output.getvalue().strip()
    return json.loads(raw) if raw else {}


def _user_step_from_payload(payload: dict[str, Any]) -> int | None:
    path = payload.get("transcriptPath")
    if not isinstance(path, str) or not path:
        return None
    try:
        _, user_step = read_turn(path)
        return user_step
    except (OSError, ValueError):
        return None


def handle_invocation(payload: dict[str, Any], cfg: dict[str, Any], trace: Path) -> dict[str, Any]:
    prompt = payload.get("lastUserInput", "")
    if not isinstance(prompt, str):
        raise ValueError("lastUserInput must be a string")
    conversation = payload.get("conversationId")
    gate = cfg.get("gates", {}).get("prompt_skill_router", {})
    mode = gate.get("mode", cfg.get("default_mode", "shadow"))
    state_path: Path | None = None
    turn: dict[str, Any] | None = None
    if isinstance(conversation, str) and conversation:
        state_path = _state_path(conversation, trace, prefix="invoke")
        turn = _turn_state(_user_step_from_payload(payload), prompt)
        if _continued(state_path, turn):
            return {}
    result = _evaluate(run_gate.handle_user_prompt_submit, {"prompt": prompt}, cfg, trace)
    if state_path is not None and turn is not None and mode == "active":
        _save_continuation(state_path, turn)
    context = result.get("hookSpecificOutput", {}).get("additionalContext", "")
    # Ephemeral append-only injection: never prepend dynamic text above the constitution prefix (prompt-cache safety).
    return {"injectSteps": [{"ephemeralMessage": context}]} if context else {}


def handle_tool(payload: dict[str, Any], cfg: dict[str, Any], trace: Path) -> dict[str, Any]:
    call = payload.get("toolCall")
    if not isinstance(call, dict) or not isinstance(call.get("name"), str) or "args" not in call:
        raise ValueError("toolCall.name and toolCall.args are required")
    normalized = {"tool_name": call["name"], "tool_input": call["args"]}
    result = _evaluate(run_gate.handle_pre_tool_use, normalized, cfg, trace)
    if result.get("decision") == "block":
        return {"decision": "deny", "reason": result["reason"]}
    return {"decision": "allow"}


def _record(line: str) -> dict[str, Any]:
    try:
        value = json.loads(line)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def _transcript_records(path: str) -> list[dict[str, Any]]:
    with Path(path).expanduser().open("rb") as stream:
        stream.seek(0, 2)
        offset = max(0, stream.tell() - MAX_TRANSCRIPT_BYTES)
        stream.seek(offset)
        tail = stream.read(MAX_TRANSCRIPT_BYTES)
    if offset:
        tail = tail.partition(b"\n")[2]
    return [_record(line) for line in tail.decode("utf-8", errors="replace").splitlines()]


def _completed_response(record: dict[str, Any]) -> str:
    if record.get("type") not in {"GENERIC", "PLANNER_RESPONSE"} or record.get("status") != "DONE" or record.get("tool_calls"):
        return ""
    content = record.get("content", "")
    return content if isinstance(content, str) else ""


def read_turn(path: str) -> tuple[str, int | None]:
    message = ""
    model_seen = False
    for record in reversed(_transcript_records(path)):
        if record.get("type") == "USER_INPUT":
            step = record.get("step_index")
            return message, step if type(step) is int else None
        if not model_seen and record.get("source") == "MODEL":
            message = _completed_response(record)
            model_seen = True
    return message, None


def _turn_state(user_step: int | None, prompt: object) -> dict[str, Any]:
    text = prompt if isinstance(prompt, str) else ""
    return {"prompt_token": hashlib.sha256(text.encode("utf-8")).hexdigest(), "user_step": user_step}


def _state_path(conversation: object, trace: Path, prefix: str = "stop") -> Path:
    if not isinstance(conversation, str) or not conversation:
        raise ValueError("conversationId must be a non-empty string")
    identifier = hashlib.sha256(conversation.encode("utf-8")).hexdigest()
    return trace.parent / "antigravity" / f"{prefix}-{identifier}.json"


def _continued(path: Path, turn: dict[str, Any]) -> bool:
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    if not isinstance(state, dict) or state.get("prompt_token") != turn["prompt_token"]:
        return False
    return state.get("user_step") is None or turn["user_step"] is None or state["user_step"] == turn["user_step"]


def _save_continuation(path: Path, turn: dict[str, Any]) -> bool:
    temporary = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=path.stem, suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(turn, stream)
        temporary.replace(path)
        return True
    except OSError:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
        return False


def _stop_message(payload: dict[str, Any], trace: Path) -> tuple[str, int | None]:
    path = payload.get("transcriptPath")
    try:
        if not isinstance(path, str) or not path:
            raise ValueError("Missing transcript path")
        return read_turn(path)
    except (OSError, ValueError):
        run_gate.log_gate_event(trace, {"client": "antigravity", "hook": "Stop", "status": "transcript_unavailable"})
        return "", None


def _continue_once(conversation: object, prompt: object, message: str, user_step: int | None, cfg: dict[str, Any], trace: Path) -> dict[str, Any]:
    state = _state_path(conversation, trace)
    turn = _turn_state(user_step, prompt)
    if _continued(state, turn):
        return {"decision": "stop"}
    result = _evaluate(run_gate.handle_stop_gate, {"last_assistant_message": message}, cfg, trace)
    if result.get("decision") != "block":
        return {"decision": "stop"}
    if not _save_continuation(state, turn):
        run_gate.log_gate_event(trace, {"client": "antigravity", "hook": "Stop", "status": "continuation_state_unavailable"})
        return {"decision": "stop"}
    return {"decision": "continue", "reason": result["reason"]}


def handle_stop(payload: dict[str, Any], cfg: dict[str, Any], trace: Path) -> dict[str, Any]:
    if payload.get("fullyIdle") is not True or payload.get("terminationReason") not in {"model_stop", "NO_TOOL_CALL"}:
        return {"decision": "stop"}
    message, user_step = _stop_message(payload, trace)
    if not message:
        return {"decision": "stop"}
    return _continue_once(payload.get("conversationId"), payload.get("lastUserInput"), message, user_step, cfg, trace)


def dispatch(hook: str, payload: dict[str, Any], cfg: dict[str, Any], trace: Path) -> dict[str, Any]:
    handlers = {"PreInvocation": handle_invocation, "PreToolUse": handle_tool, "Stop": handle_stop}
    return handlers[hook](payload, cfg, trace)


def main() -> int:
    parser = argparse.ArgumentParser(description="Run an Antigravity workspace decision gate")
    parser.add_argument("--hook", required=True, choices=["PreInvocation", "PreToolUse", "Stop"])
    args = parser.parse_args()
    cfg = run_gate.load_configuration()
    trace = run_gate.ROOT / cfg.get("trace_log", str(run_gate.DEFAULT_TRACE_LOG.relative_to(run_gate.ROOT)))
    try:
        payload = json.loads(sys.stdin.read())
        if not isinstance(payload, dict):
            raise ValueError("Expected an event object")
        result = dispatch(args.hook, payload, cfg, trace)
    except Exception as exc:
        run_gate.log_gate_event(trace, {"client": "antigravity", "hook": args.hook, "error_type": type(exc).__name__})
        print("Antigravity hook failed; check the local decision-gate trace.", file=sys.stderr)
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
