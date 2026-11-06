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
import json
import re
from pathlib import Path
from mcp.server.fastmcp import FastMCP

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTEXT_DIR = REPO_ROOT / ".context"
SUBSYSTEMS_DIR = CONTEXT_DIR / "subsystems"
LORE_FILE = CONTEXT_DIR / "design-lore-taxonomy.json"
SYMPTOM_FILE = CONTEXT_DIR / "symptom-cause-fix.md"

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
    for path in search_files:
        if not path.exists():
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
    signal = task_or_file_path.lower()
    browser_route = _browser_specialist_route(signal)
    if browser_route:
        return browser_route
    if any(k in signal for k in ("bug", "fail", "flaky", "regression", "slow", "error")):
        return {
            "specialist": ".harness/specialists/grounded-prm-debugger.md",
            "cold_memory": ".context/symptom-cause-fix.md",
            "paradigm": "CONCEPTUAL_CHAINING",
        }
    if any(k in signal for k in ("review", "diff", "pr", "audit")):
        return {
            "specialist": ".harness/review-tribunal/00-orchestrator.md",
            "cold_memory": ".context/design-lore-taxonomy.json",
            "paradigm": "EXPERT_LEXICON",
        }
    if any(k in signal for k in ("arch", "seam", "design", "interface", "atam", "couple")):
        return {
            "specialist": ".harness/specialists/system-architect-atam.md",
            "cold_memory": ".context/architecture.l1-l3.md",
            "paradigm": "EXPERT_LEXICON",
        }
    return {
        "specialist": ".harness/specialists/cmcts-solver.md",
        "cold_memory": ".context/architecture.l1-l3.md",
        "paradigm": "CHUNKED_SYMBOLISM",
    }


def _browser_specialist_route(signal: str) -> dict[str, str] | None:
    """Reuse the prompt router's browser keywords instead of maintaining a second list."""
    config_path = REPO_ROOT / ".harness" / "gates" / "decision-gates.json"
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
        conditions = config["gates"]["prompt_skill_router"]["conditions"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    browser = next((item for item in conditions if item.get("id") == "typescript-browser-apps"), {})
    if not any(re.search(r"(?<!\w)" + re.escape(word) + r"(?!\w)", signal, re.IGNORECASE) for word in browser.get("keywords", [])):
        return None
    return {
        "specialist": browser["inject_path"],
        "cold_memory": ".context/subsystems/browser-runtime.md",
        "paradigm": "CONCEPTUAL_CHAINING",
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

