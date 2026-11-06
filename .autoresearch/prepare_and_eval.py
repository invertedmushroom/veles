#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
LOCKED EVALUATOR (Karpathy Autoresearch + Meta-Harness + GEPA Pareto Frontier).
STRICTLY READ-ONLY DURING HARNESS / SKILL OPTIMIZATION RUNS.

1. Validates static 3-Tier Codified Context invariants (--check-only skips all writes).
2. Executes behavioral verification tasks in `.autoresearch/tasks.json` (if present).
3. Archives uncompressed per-task execution traces to `.autoresearch/traces/<run_id>/`.
4. Updates `.autoresearch/pareto_frontier.json` using GEPA non-dominated Pareto filtering
   and outputs sampling weights proportional to Pareto appearance frequency.
"""
from __future__ import annotations
import argparse
import hashlib
import importlib.util
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TRACES_DIR = ROOT / ".autoresearch" / "traces"
PARETO_FILE = ROOT / ".autoresearch" / "pareto_frontier.json"
TASKS_FILE = ROOT / ".autoresearch" / "tasks.json"

_routing_spec = importlib.util.spec_from_file_location("evaluator_routing", ROOT / ".harness/gates/routing.py")
routing = None
if Path(_routing_spec.origin).is_file():
    routing = importlib.util.module_from_spec(_routing_spec)
    _routing_spec.loader.exec_module(routing)

REQUIRED_FILES = [
    ROOT / "CONSTITUTION.md",
    ROOT / ".harness" / "router" / "sot-paradigm-router.md",
    ROOT / ".harness" / "specialists" / "system-architect-atam.md",
    ROOT / ".harness" / "specialists" / "cmcts-solver.md",
    ROOT / ".harness" / "specialists" / "grounded-prm-debugger.md",
    ROOT / ".harness" / "review-tribunal" / "00-orchestrator.md",
    ROOT / ".harness" / "tools" / "ast-grep.md",
    ROOT / ".harness" / "gates" / "decision-gates.json",
    ROOT / ".harness" / "gates" / "run_gate.py",
    ROOT / ".harness" / "gates" / "routing.py",
    ROOT / ".harness" / "gates" / "copilot_gate.py",
    ROOT / ".harness" / "gates" / "antigravity_gate.py",
    ROOT / ".agents" / "hooks.json",
    ROOT / ".agents" / "mcp_config.json",
    ROOT / ".github" / "hooks" / "decision-gates.json",
    ROOT / ".context" / "mcp_context_server.py",
    ROOT / ".context" / "architecture.l1-l3.md",
    ROOT / ".context" / "plan.md",
    ROOT / ".context" / "design-lore-taxonomy.json",
    ROOT / ".context" / "symptom-cause-fix.md",
    ROOT / ".harness" / "templates" / "00-subsystem-template.md",
    ROOT / ".context" / "subsystems" / "tooling.md",
    # Application contracts owned by Veles.
    ROOT / ".context" / "subsystems" / "browser-kernel.md",
    ROOT / ".context" / "subsystems" / "execution-protocol.md",
]


def get_required_files() -> list[Path]:
    try:
        registered = routing.registered_files(ROOT) if routing is not None else []
    except (OSError, ValueError, KeyError, TypeError):
        registered = []  # Detailed registration errors are reported by _validate_gate_paths.
    return sorted(set(REQUIRED_FILES) | set(registered))


def compute_harness_hash() -> str:
    h = hashlib.sha256()
    for p in get_required_files():
        if p.is_file():
            h.update(p.read_bytes())
    return h.hexdigest()[:12]


def _validate_constitution() -> list[str]:
    constitution = ROOT / "CONSTITUTION.md"
    if not constitution.is_file():
        return []  # Reported by the required-file check.

    errors: list[str] = []
    base_bytes = constitution.read_bytes()
    lines = base_bytes.decode("utf-8").splitlines()
    if len(lines) > 650:
        errors.append(f"TIER1_HOT_MEMORY_BLOAT: CONSTITUTION.md has {len(lines)} lines (max 650)")

    for mirror_name in ("AGENTS.md", "CLAUDE.md"):
        mirror = ROOT / mirror_name
        if not mirror.is_file():
            errors.append(f"MISSING_CONSTITUTION_MIRROR: {mirror_name}")
        elif mirror.read_bytes() != base_bytes:
            errors.append(f"CONSTITUTION_DRIFT: {mirror_name} differs from CONSTITUTION.md")
    return errors


def _validate_inject_path(inject_path: object) -> str | None:
    if not isinstance(inject_path, str) or not inject_path.strip():
        return f"BROKEN_GATE_INJECT_PATH: {inject_path!r} must be a non-empty relative file path"
    try:
        target = (ROOT / inject_path).resolve()
    except (OSError, ValueError) as exc:
        return f"BROKEN_GATE_INJECT_PATH: {inject_path!r}: {exc}"
    if Path(inject_path).is_absolute() or not target.is_relative_to(ROOT.resolve()) or not target.is_file():
        return f"BROKEN_GATE_INJECT_PATH: {inject_path!r} must name an existing file within the repository"
    return None


def _validate_gate_paths() -> list[str]:
    gates_file = ROOT / ".harness" / "gates" / "decision-gates.json"
    if not gates_file.is_file() or routing is None:
        return []  # Reported by the required-file check.
    try:
        conditions = routing.read_conditions(ROOT)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        return [f"INVALID_DECISION_GATES_JSON: {exc}"]

    errors: list[str] = []
    for condition in conditions:
        inject_path = condition.get("inject_path") if isinstance(condition, dict) else None
        error = _validate_inject_path(inject_path)
        if error:
            errors.append(error)
        errors.extend(_validate_context_paths(condition))
    return errors


def _validate_context_paths(condition: dict) -> list[str]:
    errors = []
    for value in routing.context_paths(condition):
        try:
            path = routing.resolve_path(ROOT, value)
            if not path.is_file():
                raise ValueError("Context reference must name an existing file")
        except (OSError, ValueError, TypeError) as exc:
            errors.append(f"BROKEN_GATE_CONTEXT_PATH: {value!r}: {exc}")
    return errors


def validate_static_architecture() -> list[str]:
    errors: list[str] = []
    lore = ROOT / ".context" / "design-lore-taxonomy.json"
    for req in get_required_files():
        if not req.is_file():
            errors.append(f"MISSING_REQUIRED_FILE: {req.relative_to(ROOT)}")
        elif req != lore and req.stat().st_size < 64:
            errors.append(f"EMPTY_OR_STUB_FILE: {req.relative_to(ROOT)} ({req.stat().st_size} bytes)")

    errors.extend(_validate_constitution())
    errors.extend(_validate_gate_paths())

    if lore.exists():
        try:
            data = json.loads(lore.read_text(encoding="utf-8"))
            if not isinstance(data, list):
                errors.append("INVALID_DESIGN_LORE: root must be a JSON list")
        except Exception as exc:
            errors.append(f"INVALID_DESIGN_LORE_JSON: {exc}")

    return errors


def run_behavioral_tasks(run_dir: Path, timeout_sec: int = 120) -> dict[str, float]:
    """Execute verifiable tasks from `.autoresearch/tasks.json` and log raw traces."""
    task_scores: dict[str, float] = {}
    if not TASKS_FILE.exists():
        return task_scores

    try:
        tasks = json.loads(TASKS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return task_scores

    for task in tasks:
        task_id = task.get("task_id", "unknown")
        cmd = task.get("test_command")
        if not cmd:
            continue

        t0 = time.time()
        proc = subprocess.run(
            cmd,
            shell=True,
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_sec,
            check=False,
        )
        elapsed = round(time.time() - t0, 3)
        passed = 1.0 if proc.returncode == 0 else 0.0
        task_scores[task_id] = passed

        # Meta-Harness raw trace retention (uncompressed stdout/stderr + metadata)
        trace_log = (
            f"=== TASK: {task_id} ===\n"
            f"COMMAND: {cmd}\n"
            f"EXIT_CODE: {proc.returncode} | ELAPSED_SEC: {elapsed}\n"
            f"--- STDOUT ---\n{proc.stdout}\n"
            f"--- STDERR ---\n{proc.stderr}\n"
        )
        (run_dir / f"trace_{task_id}.log").write_text(trace_log, encoding="utf-8")

    return task_scores


def dominates(vec_a: dict[str, float], vec_b: dict[str, float]) -> bool:
    """Return True if candidate A Pareto-dominates candidate B across shared keys."""
    keys = set(vec_a.keys()) | set(vec_b.keys())
    if not keys:
        return False
    ge_all = all(vec_a.get(k, 0.0) >= vec_b.get(k, 0.0) for k in keys)
    gt_any = any(vec_a.get(k, 0.0) > vec_b.get(k, 0.0) for k in keys)
    return ge_all and gt_any


def update_gepa_pareto_frontier(new_entry: dict) -> list[dict]:
    """Maintain non-dominated Pareto frontier P and compute GEPA sampling frequencies."""
    frontier: list[dict] = []
    if PARETO_FILE.exists():
        try:
            frontier = json.loads(PARETO_FILE.read_text(encoding="utf-8"))
        except Exception:
            frontier = []

    # Replace existing entry if same harness_hash, else add candidate
    frontier = [c for c in frontier if c.get("harness_hash") != new_entry["harness_hash"]]
    candidates = frontier + [new_entry]

    non_dominated: list[dict] = []
    for i, cand_i in enumerate(candidates):
        vec_i = cand_i.get("task_vector", {})
        is_dom = any(
            dominates(cand_j.get("task_vector", {}), vec_i)
            for j, cand_j in enumerate(candidates)
            if i != j
        )
        if not is_dom:
            non_dominated.append(cand_i)

    # Compute GEPA per-task best appearance frequency f[Phi_k]
    all_tasks = set()
    for c in non_dominated:
        all_tasks.update(c.get("task_vector", {}).keys())

    freq: dict[str, int] = {c["harness_hash"]: 0 for c in non_dominated}
    for t in all_tasks:
        max_score = max((c.get("task_vector", {}).get(t, 0.0) for c in non_dominated), default=0.0)
        for c in non_dominated:
            if c.get("task_vector", {}).get(t, 0.0) >= max_score:
                freq[c["harness_hash"]] += 1

    total_freq = sum(freq.values()) or 1
    for c in non_dominated:
        c["gepa_selection_prob"] = round(freq[c["harness_hash"]] / total_freq, 4)

    PARETO_FILE.write_text(json.dumps(non_dominated, indent=2), encoding="utf-8")
    return non_dominated


def main() -> int:
    parser = argparse.ArgumentParser(description="Locked Evaluator & GEPA Pareto Tracker")
    parser.add_argument("--candidate", default="baseline", help="Candidate identifier")
    parser.add_argument("--check-only", action="store_true", help="Run static validation without writing traces or Pareto data")
    args = parser.parse_args()

    errors = validate_static_architecture()
    if args.check_only:
        if errors:
            for err in errors:
                print(f"[FAIL] {err}", file=sys.stderr)
            return 1
        print(f"[PASS] Static architecture verified (hash={compute_harness_hash()})")
        return 0

    TRACES_DIR.mkdir(parents=True, exist_ok=True)
    run_dir = TRACES_DIR / f"{int(time.time())}_{args.candidate}"
    run_dir.mkdir(parents=True, exist_ok=True)

    static_score = 1.0 if not errors else 0.0
    task_scores = run_behavioral_tasks(run_dir) if static_score == 1.0 else {}

    task_vector = {"__static_architecture__": static_score, **task_scores}
    avg_score = round(sum(task_vector.values()) / len(task_vector), 4)

    trace_payload = {
        "candidate_id": args.candidate,
        "harness_hash": compute_harness_hash(),
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "average_score": avg_score,
        "task_vector": task_vector,
        "errors": errors,
        "trace_dir": str(run_dir.relative_to(ROOT)),
    }
    (run_dir / "eval_trace.json").write_text(json.dumps(trace_payload, indent=2), encoding="utf-8")

    if errors:
        for err in errors:
            print(f"[FAIL] {err}", file=sys.stderr)
        return 1

    frontier = update_gepa_pareto_frontier(trace_payload)
    print(
        f"[PASS] Candidate '{args.candidate}' (hash={trace_payload['harness_hash']}) "
        f"| avg_score={avg_score} | pareto_frontier_size={len(frontier)} "
        f"| traces -> {run_dir.relative_to(ROOT)}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

