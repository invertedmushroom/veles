#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp>=1.0.0,<2"]
# ///
"""
Tier 3 Cold-Memory MCP Server (Codified Context + DesignLore Retrieval).
Exposes subsystem specs, trigger-table agent routing, symptom-cause-fix lookup,
historical design-tradeoff lore, and composite change-context retrieval on demand
so Tier 1 stays lean.
"""
from __future__ import annotations
import importlib.util
from pathlib import Path
from typing import Any
from mcp.server.fastmcp import FastMCP

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTEXT_DIR = REPO_ROOT / ".context"
SUBSYSTEMS_DIR = CONTEXT_DIR / "subsystems"
LORE_FILE = CONTEXT_DIR / "design-lore-taxonomy.json"
SYMPTOM_FILE = CONTEXT_DIR / "symptom-cause-fix.md"
_DEFAULT_LORE_FILE = LORE_FILE


def _load_gate_module(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, REPO_ROOT / ".harness/gates" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


routing = _load_gate_module("context_routing", "routing.py")
context_query = _load_gate_module("context_query", "context_query.py")

mcp = FastMCP("codified-context-tier3")


def _resolved_lore_file() -> Path:
    return LORE_FILE if LORE_FILE != _DEFAULT_LORE_FILE else (CONTEXT_DIR / "design-lore-taxonomy.json")


def _read_only_tool():
    try:
        from mcp.types import ToolAnnotations
        return mcp.tool(
            annotations=ToolAnnotations(
                readOnlyHint=True,
                destructiveHint=False,
                idempotentHint=True,
                openWorldHint=False,
            )
        )
    except (ImportError, TypeError):
        return mcp.tool()


@_read_only_tool()
def list_subsystems() -> list[dict[str, str]]:
    """List all documented Tier 3 subsystem specifications and their @META headers."""
    results = []
    if not SUBSYSTEMS_DIR.exists():
        return results
    for path in sorted(SUBSYSTEMS_DIR.glob("*.md")):
        meta, _ = context_query.parse_meta_header(path.read_text(encoding="utf-8", errors="replace"))
        results.append({"subsystem": path.stem, "path": context_query.relative_posix(path, REPO_ROOT), "meta": meta})
    return results


@_read_only_tool()
def find_relevant_context(query: str) -> list[dict[str, str]]:
    """Search Tier 3 cold-memory specs and symptom-cause-fix matrices with section/row slicing."""
    search_files = list(SUBSYSTEMS_DIR.glob("*.md")) + [
        CONTEXT_DIR / "architecture.l1-l3.md",
        SYMPTOM_FILE,
    ]
    try:
        search_files.extend(routing.reference_files(REPO_ROOT))
    except (OSError, ValueError, KeyError, TypeError):
        pass  # Static validation reports invalid registrations; actual contracts remain searchable.
    return context_query.search_context_files(REPO_ROOT, search_files, query)


@_read_only_tool()
def suggest_agent(task_or_file_path: str) -> dict[str, str]:
    """Recommend the Tier 2 Specialist and Tier 3 spec based on task signals or file paths."""
    try:
        recommendation = routing.recommend(REPO_ROOT, task_or_file_path)
    except (OSError, ValueError, KeyError, TypeError):
        recommendation = {}
    return recommendation or {
        "specialist": ".harness/specialists/cmcts-solver.md",
        "cold_memory": ".context/architecture.l1-l3.md",
        "paradigm": "CHUNKED_SYMBOLISM",
    }


@_read_only_tool()
def query_design_lore(subsystem_or_concern: str) -> list[dict[str, Any]]:
    """Retrieve historical design trade-offs and rejected alternatives (DesignLore)."""
    return context_query.query_lore(_resolved_lore_file(), query=subsystem_or_concern)


@_read_only_tool()
def get_context_for_change(file_paths: list[str] = (), query: str = "") -> dict[str, Any]:
    """Return sliced subsystem specs, matching symptom rows, DesignLore, and specialist routing in one call."""
    return context_query.get_context_for_change(
        REPO_ROOT,
        file_paths=file_paths,
        query=query,
        routing_module=routing,
        context_dir=CONTEXT_DIR,
        subsystems_dir=SUBSYSTEMS_DIR,
        lore_file=_resolved_lore_file(),
        symptom_file=SYMPTOM_FILE,
    )


if __name__ == "__main__":
    mcp.run()
