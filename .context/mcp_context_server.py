#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp>=1.0.0,<2"]
# ///
"""
Tier 3 Cold-Memory MCP Server (Codified Context + DesignLore Retrieval).
Exposes subsystem specs, trigger-table agent routing, symptom-cause-fix lookup,
and historical design-tradeoff lore on demand so Tier 1 stays lean.
"""
from __future__ import annotations
import importlib.util
import json
import re
from pathlib import Path
from mcp.server.fastmcp import FastMCP

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTEXT_DIR = REPO_ROOT / ".context"
SUBSYSTEMS_DIR = CONTEXT_DIR / "subsystems"
LORE_FILE = CONTEXT_DIR / "design-lore-taxonomy.json"
SYMPTOM_FILE = CONTEXT_DIR / "symptom-cause-fix.md"

_routing_spec = importlib.util.spec_from_file_location("context_routing", REPO_ROOT / ".harness/gates/routing.py")
routing = importlib.util.module_from_spec(_routing_spec)
_routing_spec.loader.exec_module(routing)

mcp = FastMCP("codified-context-tier3")


@mcp.tool()
def list_subsystems() -> list[dict[str, str]]:
    """List all documented Tier 3 subsystem specifications and their @META headers."""
    results = []
    if not SUBSYSTEMS_DIR.exists():
        return results
    for path in sorted(SUBSYSTEMS_DIR.glob("*.md")):
        first_lines = path.read_text(encoding="utf-8", errors="replace").splitlines()[:5]
        meta = next((line for line in first_lines if line.startswith("@META")), "")
        results.append({"subsystem": path.stem, "path": str(path.relative_to(REPO_ROOT)), "meta": meta})
    return results


@mcp.tool()
def find_relevant_context(query: str) -> list[dict[str, str]]:
    """Search Tier 3 cold-memory specs and symptom-cause-fix matrices by keyword/symbol."""
    tokens = [t.lower() for t in re.split(r"\W+", query) if len(t) > 2]
    matches = []
    search_files = list(SUBSYSTEMS_DIR.glob("*.md")) + [
        CONTEXT_DIR / "architecture.l1-l3.md",
        SYMPTOM_FILE,
    ]
    try:
        search_files.extend(routing.reference_files(REPO_ROOT))
    except (OSError, ValueError, KeyError, TypeError):
        pass  # Static validation reports invalid registrations; actual contracts remain searchable.
    for path in sorted(set(search_files)):
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        score = sum(text.lower().count(tok) for tok in tokens)
        if score > 0:
            matches.append({
                "path": str(path.relative_to(REPO_ROOT)),
                "relevance_score": str(score),
                "excerpt": "\n".join(text.splitlines()[:40]),
            })
    return sorted(matches, key=lambda x: int(x["relevance_score"]), reverse=True)[:5]


@mcp.tool()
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


@mcp.tool()
def query_design_lore(subsystem_or_concern: str) -> list[dict]:
    """Retrieve historical design trade-offs and rejected alternatives (DesignLore)."""
    if not LORE_FILE.exists():
        return []
    entries = json.loads(LORE_FILE.read_text(encoding="utf-8"))
    q = subsystem_or_concern.lower()
    return [
        e for e in entries
        if q in json.dumps(e).lower()
    ]


if __name__ == "__main__":
    mcp.run()

