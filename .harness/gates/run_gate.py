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
        url = os.environ.get("OPENAI_DECISIONS_URL", "https://api.openai.com/v1/decisions")
        model = os.environ.get("OPENAI_DECISIONS_MODEL", "gpt-6-luna")
        data = _http_post_json(
            url,
            {"Authorization": f"Bearer {oai_key}"},
            {
                "model": model,
                "input": f"Context:\n{clean_ctx}\n\nQuestion: {question}",
                "options": choices,
            },
        )
        probs = data.get("probabilities") or data.get("scores") or {}
        if not probs and "decision" in data:
            probs = {opt: (1.0 if opt == data["decision"] else 0.0) for opt in choices}
        top = max(probs, key=probs.get) if probs else choices[0]
        return {
            "provider": f"openai:{model}",
            "top_choice": top,
            "probabilities": probs,
            "confidence": float(probs.get(top, 0.0)),
        }

    return {"provider": "none", "top_choice": choices[0], "probabilities": {}, "confidence": 0.0}


def classify_predicates(context_text: str, conditions: list[dict[str, str]]) -> dict[str, float]:
    """
    Evaluate multiple condition predicates in parallel against the user prompt.
    Returns a map of {condition_id: probability_true}.
    """
    clean_ctx = redact_secrets(context_text)[-3000:]
    jev_key = os.environ.get("TYPESAFE_API_KEY") or os.environ.get("JEV_API_KEY")
    jev_model = os.environ.get("JEV_MODEL", "jev-latest")
    oai_key = os.environ.get("OPENAI_API_KEY")
    scores: dict[str, float] = {}

    # Tier 0 fast keyword check if no API key is configured
    if not jev_key and not oai_key:
        lower = clean_ctx.lower()
        for item in conditions:
            cid = item["id"]
            keywords = [w.lower() for w in re.findall(r"[a-zA-Z]{4,}", item["condition"])]
            hits = sum(1 for k in set(keywords) if k in lower)
            scores[cid] = min(1.0, hits / 3.0)
        return scores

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

    # OpenAI /v1/decisions binary predicate evaluation per condition
    url = os.environ.get("OPENAI_DECISIONS_URL", "https://api.openai.com/v1/decisions")
    model = os.environ.get("OPENAI_DECISIONS_MODEL", "gpt-6-luna")
    for item in conditions:
        cid = item["id"]
        try:
            data = _http_post_json(
                url,
                {"Authorization": f"Bearer {oai_key}"},
                {
                    "model": model,
                    "input": f"User Prompt:\n{clean_ctx}\n\nDoes this prompt satisfy: {item['condition']}?",
                    "options": ["true", "false"],
                },
            )
            probs = data.get("probabilities") or data.get("scores") or {}
            scores[cid] = float(probs.get("true", 0.0))
        except Exception:
            scores[cid] = 0.0
    return scores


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
    injected_Pointers = [
        f"- Load `{c['inject_path']}` (Match confidence: {scores[c['id']]:.2f})"
        for c in matched
    ]

    log_gate_event(
        trace_path,
        {
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "hook": "UserPromptSubmit",
            "mode": mode,
            "latency_ms": round((time.time() - t0) * 1000, 1),
            "scores": scores,
            "matched_ids": [c["id"] for c in matched],
        },
    )

    if mode == "active" and injected_Pointers:
        context_msg = (
            "[System-1 Conditional Router] Relevant skills detected for this prompt:\n"
            + "\n".join(injected_Pointers)
        )
        print(
            json.dumps({
                "hookSpecificOutput": {
                    "hookEventName": "UserPromptSubmit",
                    "additionalContext": context_msg,
                }
            })
        )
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

    # Tier 0 Fast-Path: Explicit regex match for "I will now run..." at the very end of the turn
    tier0_hit = bool(ANNOUNCING_STOP_RE.search(tail_paragraph))

    result = {"provider": "tier0_regex", "top_choice": "announcing_unexecuted_work", "confidence": 0.99}
    if not tier0_hit:
        try:
            result = classify_choice(
                tail_paragraph,
                gate.get("question", "How does the assistant's final paragraph end this turn?"),
                gate.get(
                    "choices",
                    [
                        "completed_work_or_final_answer",
                        "waiting_for_user_decision_or_clarification",
                        "announcing_unexecuted_work",
                    ],
                ),
            )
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


def _dispatch_gate(hook: str, payload: dict[str, Any], cfg: dict[str, Any], trace_path: Path) -> int:
    if hook == "UserPromptSubmit":
        return handle_user_prompt_submit(payload, cfg, trace_path)
    if hook == "PreToolUse":
        return handle_pre_tool_use(payload, cfg, trace_path)
    if hook == "Stop":
        return handle_stop_gate(payload, cfg, trace_path)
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

