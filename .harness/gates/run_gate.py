#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
System-1 Decision Gate Runner (Deterministic Tier 0 + Jev / OpenAI Decisions API Tier 1).

Supported Hooks:
  - UserPromptSubmit : Evaluates specialist trigger conditions & injects matching .harness/ pointers
  - PreToolUse       : Blocks secret/credential leaks & dangerous unapproved commands
  - Stop             : Blocks premature turn endings where the agent announces unexecuted work
  - PreCompact       : Scores prior tool outputs (0..1) so dead logs fold while active files stay
"""
from __future__ import annotations
import argparse
import importlib.util
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent.parent
CONFIG_PATH = ROOT / ".harness" / "gates" / "decision-gates.json"
DEFAULT_TRACE_LOG = ROOT / ".autoresearch" / "traces" / "decision_gates.jsonl"

_routing_spec = importlib.util.spec_from_file_location("harness_routing", Path(__file__).with_name("routing.py"))
routing = importlib.util.module_from_spec(_routing_spec)
_routing_spec.loader.exec_module(routing)

_context_query_path = Path(__file__).with_name("context_query.py")
context_query = None
if _context_query_path.is_file():
    _cq_spec = importlib.util.spec_from_file_location("harness_context_query", _context_query_path)
    if _cq_spec is not None and _cq_spec.loader is not None:
        context_query = importlib.util.module_from_spec(_cq_spec)
        _cq_spec.loader.exec_module(context_query)

# ---------------------------------------------------------------------------
# Tier 0: Deterministic Redaction & Fast-Path Regex Rules (0ms, $0)
# ---------------------------------------------------------------------------
SECRET_VALUE_RE = re.compile(
    r"(sk-[A-Za-z0-9_\-]{20,}|gsk_[A-Za-z0-9_\-]{20,}|apikey_[A-Za-z0-9_\-]{20,}|"
    r"ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_\-]{30,}|"
    r"Bearer\s+[A-Za-z0-9_\-\.~+/]+=*)",
    re.IGNORECASE,
)

RESTRICTED_PATH_RE = re.compile(
    r"(?<![\w.-])(?:\.env(?:\.[\w-]+)*|id_rsa|id_ed25519|credentials\.json|"
    r"[^\s/\\\"']*\.(?:pem|kdbx))(?![\w.-])",
    re.IGNORECASE,
)

ANNOUNCING_STOP_RE = re.compile(
    r"(?:\bI(?:'ll| will)\s+(?:now\s+)?(?:run|execute|check|inspect|test|update|edit)\b|"
    r"\bLet(?:'s| me)\s+(?:now\s+)?(?:run|check|test|inspect|verify)\b)\s*[^?.!]*[:.]?\s*$",
    re.IGNORECASE | re.MULTILINE,
)

QUESTION_ENDING_RE = re.compile(r"\?\s*[\"'`)\]]*\s*$")


def redact_secrets(text: str) -> str:
    """Redact credentials before sending any payload to an external classifier."""
    return SECRET_VALUE_RE.sub("<REDACTED>", text or "")


# ---------------------------------------------------------------------------
# Tier 1: System-1 Classifier Clients (Jev API & OpenAI /v1/decisions)
# ---------------------------------------------------------------------------
def _http_post_json(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: float = 2.5) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _probability(value: Any) -> float:
    probability = float(value)
    if not 0.0 <= probability <= 1.0:
        raise ValueError("Decision probability must be between zero and one")
    return probability


def _openai_answers(context_text: str, questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    data = _http_post_json(
        os.environ.get("OPENAI_DECISIONS_URL", "https://api.openai.com/v1/decisions"),
        {"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
        {"model": os.environ.get("OPENAI_DECISIONS_MODEL", "gpt-6-luna"), "input": context_text, "questions": questions},
    )
    answers = data.get("answers")
    if not isinstance(answers, list):
        raise ValueError("Decisions response must contain an answers array")
    return answers


def _openai_choice(context_text: str, question: str, choices: list[str]) -> dict[str, Any]:
    answers = _openai_answers(context_text, [{
        "type": "choice", "name": "classification", "instructions": question,
        "choices": [{"value": choice, "description": choice.replace("_", " ")} for choice in choices],
    }])
    answer = next((item for item in answers if item.get("type") == "choice"), {})
    top = answer.get("choice", choices[0])
    if top not in choices:
        raise ValueError("Decision choice was not one of the supplied choices")
    return {
        "provider": f"openai:{os.environ.get('OPENAI_DECISIONS_MODEL', 'gpt-6-luna')}",
        "top_choice": top,
        "probabilities": {item["value"]: _probability(item["probability"]) for item in answer.get("probabilities", [])},
        "confidence": _probability(answer.get("confidence", 0.0)),
    }


def classify_choice(context_text: str, question: str, choices: list[str]) -> dict[str, Any]:
    """
    Evaluate a discrete N-way choice using Jev (`TYPESAFE_API_KEY`/`JEV_API_KEY`) or OpenAI Decisions API (`OPENAI_API_KEY`).
    Returns: {"provider": str, "top_choice": str, "probabilities": dict[str, float], "confidence": float}
    """
    clean_ctx = redact_secrets(context_text)[-4000:]
    jev_key = os.environ.get("TYPESAFE_API_KEY") or os.environ.get("JEV_API_KEY")
    jev_model = os.environ.get("JEV_MODEL", "jev-latest")
    oai_key = os.environ.get("OPENAI_API_KEY")

    if jev_key:
        url = os.environ.get("JEV_API_URL", "https://api.typesafe.ai/v1/jev/decide")
        data = _http_post_json(
            url,
            {"Authorization": f"Bearer {jev_key}"},
            {"model": jev_model, "mode": "choice", "context": clean_ctx, "question": question, "options": choices},
        )
        probs: dict[str, float] = data.get("probabilities") or {
            opt: (1.0 if opt == data.get("choice") else 0.0) for opt in choices
        }
        top = max(probs, key=probs.get)
        return {
            "provider": f"jev:{jev_model}",
            "top_choice": top,
            "probabilities": probs,
            "confidence": float(data.get("confidence", probs.get(top, 0.0))),
        }

    if oai_key:
        res = _openai_choice(clean_ctx, question, choices)
        return {**res, "status": "decided" if res.get("confidence", 0.0) > 0.0 else "undecided"}

    return {
        "provider": "none",
        "status": "undecided",
        "top_choice": choices[0],
        "probabilities": {},
        "confidence": 0.0,
    }


def _offline_predicate_score(prompt: str, condition: dict[str, Any]) -> float:
    return routing.offline_score(prompt, condition)


def _openai_predicates(context_text: str, conditions: list[dict[str, Any]]) -> dict[str, float]:
    questions = [{"type": "predicate", "name": item["id"], "instructions": item["condition"]} for item in conditions]
    answers = _openai_answers(context_text, questions)
    scores = {item["id"]: 0.0 for item in conditions}
    for answer in answers:
        name = answer.get("name")
        if answer.get("type") == "predicate" and name in scores:
            scores[name] = _probability(answer["probability"])
    return scores


def classify_predicates(context_text: str, conditions: list[dict[str, Any]]) -> dict[str, float]:
    """
    Evaluate multiple condition predicates in parallel against the user prompt.
    Returns a map of {condition_id: probability_true}.
    """
    clean_ctx = redact_secrets(context_text)[-3000:]
    jev_key = os.environ.get("TYPESAFE_API_KEY") or os.environ.get("JEV_API_KEY")
    jev_model = os.environ.get("JEV_MODEL", "jev-latest")
    oai_key = os.environ.get("OPENAI_API_KEY")

    # Tier 0 fast keyword check if no API key is configured
    if not jev_key and not oai_key:
        return {item["id"]: _offline_predicate_score(clean_ctx, item) for item in conditions}

    if jev_key:
        url = os.environ.get("JEV_API_URL", "https://api.typesafe.ai/v1/jev/decide")
        data = _http_post_json(
            url,
            {"Authorization": f"Bearer {jev_key}"},
            {
                "model": jev_model,
                "mode": "multi_predicate",
                "context": clean_ctx,
                "predicates": {c["id"]: c["condition"] for c in conditions},
            },
        )
        return {k: float(v) for k, v in (data.get("probabilities") or {}).items()}

    return _openai_predicates(clean_ctx, conditions)


# ---------------------------------------------------------------------------
# Trace Logger (Meta-Harness & Shadow-Mode Audit Trail)
# ---------------------------------------------------------------------------
def log_gate_event(trace_path: Path, record: dict[str, Any]) -> None:
    try:
        trace_path.parent.mkdir(parents=True, exist_ok=True)
        with trace_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Gate Handlers
# ---------------------------------------------------------------------------
def _context_pointers(prompt: str) -> list[str]:
    if context_query is None:
        return []
    try:
        return context_query.build_prompt_context_pointers(ROOT, prompt)
    except Exception:
        return []


def _emit_prompt_context(
    matched: list[dict[str, Any]],
    scores: dict[str, float],
    extra_pointers: list[str] | tuple[str, ...] = (),
) -> None:
    if not matched and not extra_pointers:
        return
    pointers = [f"- Load `{item['inject_path']}` (Routing score: {scores[item['id']]:.2f})" for item in matched]
    pointers.extend(extra_pointers)
    header = (
        "[System-1 Conditional Router] Relevant skills detected for this prompt:\n"
        if matched
        else "[System-1 Conditional Router] Relevant Tier-3 context detected for this prompt:\n"
    )
    context = header + "\n".join(pointers)
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": context}}))


def handle_user_prompt_submit(payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> int:
    t0 = time.time()
    gate = cfg.get("gates", {}).get("prompt_skill_router", {})
    mode = gate.get("mode", cfg.get("default_mode", "shadow"))
    threshold = float(gate.get("threshold", 0.85))
    conditions = gate.get("conditions", [])

    prompt = payload.get("prompt") or payload.get("user_prompt") or ""
    if not prompt or not conditions:
        return 0

    try:
        scores = classify_predicates(prompt, conditions)
    except Exception as exc:
        log_gate_event(trace_path, {"hook": "UserPromptSubmit", "error": str(exc)})
        return 0

    matched = [c for c in conditions if scores.get(c["id"], 0.0) >= threshold]
    extra_pointers = _context_pointers(prompt)
    log_gate_event(
        trace_path,
        {
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "hook": "UserPromptSubmit",
            "mode": mode,
            "latency_ms": round((time.time() - t0) * 1000, 1),
            "scores": scores,
            "matched_ids": [c["id"] for c in matched],
            "context_pointer_count": len(extra_pointers),
        },
    )

    if mode == "active":
        _emit_prompt_context(matched, scores, extra_pointers)
    return 0


def handle_pre_tool_use(payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> int:
    t0 = time.time()
    tool_name = payload.get("tool_name", "")
    tool_input = json.dumps(payload.get("tool_input", {}))

    # Tier 0: Deterministic check for secret files or unapproved external piping
    if RESTRICTED_PATH_RE.search(tool_input):
        reason = "Blocked by Tier-0 PreToolUse Gate: Attempted access to restricted secret/credential path."
        log_gate_event(
            trace_path,
            {
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "hook": "PreToolUse",
                "tier": "tier0_deterministic",
                "tool": tool_name,
                "decision": "block",
                "latency_ms": round((time.time() - t0) * 1000, 2),
            },
        )
        print(json.dumps({"decision": "block", "reason": reason}))
        return 0

    return 0


def _classify_stop(tail_paragraph: str, gate: dict[str, Any]) -> dict[str, Any]:
    if ANNOUNCING_STOP_RE.search(tail_paragraph):
        return {"provider": "tier0_regex", "top_choice": "announcing_unexecuted_work", "confidence": 0.99}
    return classify_choice(
        tail_paragraph,
        gate.get("question", "How does the assistant's final paragraph end this turn?"),
        gate.get("choices", ["completed_work_or_final_answer", "waiting_for_user_decision_or_clarification", "announcing_unexecuted_work"]),
    )


def handle_stop_gate(payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> int:
    t0 = time.time()
    if payload.get("stop_hook_active"):
        return 0  # Prevent infinite stop-hook loops

    gate = cfg.get("gates", {}).get("premature_stop_guard", {})
    mode = gate.get("mode", cfg.get("default_mode", "shadow"))
    last_msg = (payload.get("last_assistant_message") or payload.get("transcript_tail") or "").strip()
    if not last_msg:
        return 0

    tail_paragraph = last_msg.split("\n\n")[-1].strip()

    # Tier 0 Fast-Path: Legitimate question to user -> allow stop immediately (0ms)
    if QUESTION_ENDING_RE.search(tail_paragraph):
        return 0

    try:
        result = _classify_stop(tail_paragraph, gate)
    except Exception as exc:
        log_gate_event(trace_path, {"hook": "Stop", "error": str(exc)})
        return 0

    should_block = (
        result["top_choice"] == gate.get("block_on", "announcing_unexecuted_work")
        and result["confidence"] >= float(gate.get("min_confidence", 0.75))
    )

    log_gate_event(
        trace_path,
        {
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "hook": "Stop",
            "mode": mode,
            "latency_ms": round((time.time() - t0) * 1000, 1),
            "provider": result.get("provider"),
            "top_choice": result.get("top_choice"),
            "confidence": result.get("confidence"),
            "would_block": should_block,
        },
    )

    if mode == "active" and should_block:
        print(
            json.dumps({
                "decision": "block",
                "reason": gate.get(
                    "remediation_nudge",
                    "You ended the turn by announcing the next step instead of executing it. Execute the step now.",
                ),
            })
        )
    return 0


def load_configuration() -> dict[str, Any]:
    try:
        cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return cfg if isinstance(cfg, dict) else {}


def _parse_payload(raw_stdin: str) -> dict[str, Any]:
    try:
        payload = json.loads(raw_stdin or "{}")
    except ValueError:
        return {}
    return payload if isinstance(payload, dict) else {}


def _offline_fold_score(content: str, active_tokens: set[str]) -> float:
    if not content.strip():
        return 1.0
    words = {w.lower() for w in re.findall(r"[A-Za-z0-9_./-]{3,}", content)}
    if active_tokens and (words & active_tokens):
        return 0.15
    if len(content) > 600:
        return 0.9
    return 0.5


def handle_pre_compact(payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> int:
    t0 = time.time()
    gate = cfg.get("gates", {}).get("context_fold_relevance", {})
    mode = gate.get("mode", cfg.get("default_mode", "shadow"))
    threshold = float(gate.get("fold_if_done_score_above", 0.8))
    raw_items = payload.get("tool_outputs") or payload.get("items") or []
    if not isinstance(raw_items, list) or not raw_items:
        return 0

    active_task = str(payload.get("prompt") or payload.get("active_task") or "")
    active_tokens = {w.lower() for w in re.findall(r"[A-Za-z0-9_./-]{3,}", active_task)}
    scores: dict[str, float] = {}
    for idx, item in enumerate(raw_items):
        if isinstance(item, dict):
            item_id = str(item.get("id") or f"item_{idx}")
            text = str(item.get("content") or item.get("output") or "")
        else:
            item_id = f"item_{idx}"
            text = str(item)
        scores[item_id] = _offline_fold_score(text, active_tokens)

    fold_ids = [item_id for item_id, score in scores.items() if score >= threshold]
    log_gate_event(
        trace_path,
        {
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "hook": "PreCompact",
            "mode": mode,
            "latency_ms": round((time.time() - t0) * 1000, 1),
            "scores": scores,
            "fold_ids": fold_ids,
        },
    )
    if mode == "active" and fold_ids:
        print(
            json.dumps({
                "hookSpecificOutput": {
                    "hookEventName": "PreCompact",
                    "foldIds": fold_ids,
                    "scores": scores,
                }
            })
        )
    return 0


def _dispatch_gate(hook: str, payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> int:
    if hook == "UserPromptSubmit":
        return handle_user_prompt_submit(payload, cfg, trace_path)
    if hook == "PreToolUse":
        return handle_pre_tool_use(payload, cfg, trace_path)
    if hook == "Stop":
        return handle_stop_gate(payload, cfg, trace_path)
    if hook == "PreCompact":
        return handle_pre_compact(payload, cfg, trace_path)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Run System-1 Decision Gate Hook")
    parser.add_argument("--hook", required=True, choices=["UserPromptSubmit", "PreToolUse", "Stop", "PreCompact"])
    parser.add_argument("--input-json", default="", help="Optional inline JSON payload for CLI testing")
    parser.add_argument("--skip-copilot-compat", action="store_true", help="Let native Copilot hooks handle timestamped compatibility callbacks")
    args = parser.parse_args()

    raw_stdin = args.input_json or (sys.stdin.read() if not sys.stdin.isatty() else "{}")
    payload = _parse_payload(raw_stdin)
    if args.skip_copilot_compat and payload.get("hook_event_name") == args.hook and "timestamp" in payload:
        return 0

    cfg = load_configuration()
    trace_path = ROOT / cfg.get("trace_log", str(DEFAULT_TRACE_LOG.relative_to(ROOT)))
    return _dispatch_gate(args.hook, payload, cfg, trace_path)


if __name__ == "__main__":
    raise SystemExit(main())

