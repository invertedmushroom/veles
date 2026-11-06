"""Registry-driven specialist matching and repository-local context paths."""
from __future__ import annotations

import fnmatch
import json
from pathlib import Path
import re
from typing import Any


def read_conditions(root: Path) -> list[dict[str, Any]]:
    config = json.loads((root / ".harness/gates/decision-gates.json").read_text(encoding="utf-8"))
    conditions = config["gates"]["prompt_skill_router"]["conditions"]
    if not isinstance(conditions, list):
        raise ValueError("prompt_skill_router.conditions must be a list")
    identifiers = set()
    for condition in conditions:
        _validate_condition(condition)
        if condition["id"] in identifiers:
            raise ValueError("Duplicate routing condition ID")
        identifiers.add(condition["id"])
    if sum(bool(item.get("fallback")) for item in conditions) > 1:
        raise ValueError("Only one fallback condition is allowed")
    return conditions


def _validate_condition(condition: object) -> None:
    if not isinstance(condition, dict):
        raise ValueError("Each condition must be an object")
    for field in ("id", "condition"):
        value = condition.get(field)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{field} must be a non-empty string")
    for field in ("keywords", "globs", "references"):
        _validate_string_list(field, condition.get(field, []))
    if type(condition.get("priority", 0)) is not int:
        raise ValueError("priority must be an integer")
    if type(condition.get("fallback", False)) is not bool:
        raise ValueError("fallback must be a boolean")
    if condition.get("paradigm", "CONCEPTUAL_CHAINING") not in ("CONCEPTUAL_CHAINING", "CHUNKED_SYMBOLISM", "EXPERT_LEXICON"):
        raise ValueError("Unknown routing paradigm")


def _validate_string_list(field: str, values: object) -> None:
    if not isinstance(values, list) or any(not isinstance(value, str) or not value.strip() for value in values):
        raise ValueError(f"{field} must be a list of non-empty strings")


def resolve_path(root: Path, value: object) -> Path:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Expected a non-empty repository-relative file path")
    target = (root / value).resolve()
    if Path(value).is_absolute() or not target.is_relative_to(root.resolve()):
        raise ValueError("Routing paths must stay inside the repository")
    return target


def context_paths(condition: dict[str, Any]) -> list[object]:
    return [condition.get("cold_memory"), *condition.get("references", [])]


def registered_files(root: Path) -> list[Path]:
    paths = set()
    for condition in read_conditions(root):
        for value in [condition.get("inject_path"), *context_paths(condition)]:
            paths.add(resolve_path(root, value))
    return sorted(paths)


def reference_files(root: Path) -> list[Path]:
    return sorted({
        resolve_path(root, value)
        for condition in read_conditions(root)
        for value in context_paths(condition)
        if isinstance(value, str) and value.endswith(".md")
    })


def matches(signal: str, condition: dict[str, Any]) -> bool:
    keyword_match = any(
        re.search(r"(?<!\w)" + re.escape(word) + r"(?!\w)", signal, re.IGNORECASE)
        for word in condition.get("keywords", [])
    )
    paths = [part.strip("\"'`.,;:()[]").replace("\\", "/").casefold() for part in signal.split()]
    glob_match = any(
        fnmatch.fnmatchcase(path, candidate)
        for path in paths for pattern in condition.get("globs", [])
        for candidate in {pattern.casefold(), pattern.casefold().removeprefix("**/")}
    )
    return keyword_match or glob_match


def offline_score(signal: str, condition: dict[str, Any]) -> float:
    if "keywords" in condition or "globs" in condition:
        return float(matches(signal, condition))
    words = set(re.findall(r"[a-zA-Z]{4,}", condition["condition"].lower()))
    return min(1.0, sum(word in signal.lower() for word in words) / 3.0)


def recommend(root: Path, signal: str) -> dict[str, str]:
    conditions = read_conditions(root)
    fallback = next((item for item in conditions if item.get("fallback")), None)
    matched = [item for item in conditions if matches(signal, item)]
    selected = max(matched, key=lambda item: item.get("priority", 0), default=fallback)
    if selected is None:
        return {}
    for value in [selected.get("inject_path"), *context_paths(selected)]:
        resolve_path(root, value)
    return {
        "specialist": selected["inject_path"],
        "cold_memory": selected["cold_memory"],
        "paradigm": selected.get("paradigm", "CONCEPTUAL_CHAINING"),
    }
