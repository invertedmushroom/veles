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
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TRACES_DIR = ROOT / ".autoresearch" / "traces"
PARETO_FILE = ROOT / ".autoresearch" / "pareto_frontier.json"
TASKS_FILE = ROOT / ".autoresearch" / "tasks.json"

_process_spec = importlib.util.spec_from_file_location("evaluator_task_process", ROOT / ".autoresearch/task_process.py")
task_process = None
if Path(_process_spec.origin).is_file():
    task_process = importlib.util.module_from_spec(_process_spec)
    _process_spec.loader.exec_module(task_process)

_routing_spec = importlib.util.spec_from_file_location("evaluator_routing", ROOT / ".harness/gates/routing.py")
routing = None
if Path(_routing_spec.origin).is_file():
    routing = importlib.util.module_from_spec(_routing_spec)
    _routing_spec.loader.exec_module(routing)

_gate_spec = importlib.util.spec_from_file_location("evaluator_run_gate", ROOT / ".harness/gates/run_gate.py")
run_gate = None
try:
    if Path(_gate_spec.origin).is_file():
        run_gate = importlib.util.module_from_spec(_gate_spec)
        _gate_spec.loader.exec_module(run_gate)
except OSError:
    run_gate = None  # Missing gate dependencies are reported by the required-file check.

REQUIRED_FILES = [
    ROOT / ".autoresearch" / "task_process.py",
    ROOT / "CONSTITUTION.md",
    ROOT / ".harness" / "router" / "sot-paradigm-router.md",
    ROOT / ".harness" / "specialists" / "system-architect-atam.md",
    ROOT / ".harness" / "specialists" / "cmcts-solver.md",
    ROOT / ".harness" / "specialists" / "grounded-prm-debugger.md",
    ROOT / ".harness" / "review-tribunal" / "00-orchestrator.md",
    ROOT / ".harness" / "tools" / "ast-grep.md",
    ROOT / ".harness" / "tools" / "windows-shell.md",
    ROOT / ".harness" / "gates" / "decision-gates.json",
    ROOT / ".harness" / "gates" / "run_gate.py",
    ROOT / ".harness" / "gates" / "routing.py",
    ROOT / ".harness" / "gates" / "context_query.py",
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


def _scan_cold_memory_secrets() -> list[str]:
    """Fail closed: a credential written into .context/ blocks --check-only.

    The scan also covers .context/evals/ fixtures: construct any fixture
    credential dynamically (e.g. "sk-" + "x" * 24) or keep it below the
    regex length floor instead of embedding a literal long token.
    """
    if run_gate is None:
        return []  # The missing runner is reported by the required-file check.
    errors: list[str] = []
    context_dir = ROOT / ".context"
    for path in sorted(context_dir.rglob("*")) if context_dir.is_dir() else []:
        if not path.is_file() or path.stat().st_size > 1_000_000:
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        for match in run_gate.SECRET_VALUE_RE.finditer(text):
            token = match.group(0)
            # Prose mentions such as "bearer auth" are not credentials; real bearer tokens are long.
            if token.lower().startswith("bearer") and len(token.split(None, 1)[-1]) < 20:
                continue
            errors.append(f"SECRET_IN_COLD_MEMORY: {path.relative_to(ROOT)}")
            break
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
    errors.extend(_scan_cold_memory_secrets())

    if lore.exists():
        try:
            data = json.loads(lore.read_text(encoding="utf-8"))
            if not isinstance(data, list):
                errors.append("INVALID_DESIGN_LORE: root must be a JSON list")
        except Exception as exc:
            errors.append(f"INVALID_DESIGN_LORE_JSON: {exc}")

    return errors


def _task_command(task: dict, run_dir: Path):
    argv, legacy = task.get("test_argv"), task.get("test_command")
    if (argv is None) == (legacy is None):
        raise ValueError("Each task needs exactly one of test_argv or test_command")
    if legacy is not None:
        if not isinstance(legacy, str) or not legacy.strip():
            raise ValueError("test_command must be a non-empty string")
        return legacy
    task_process.validate_argv(argv)
    for key, value in {"{python}": sys.executable, "{repo_root}": str(ROOT), "{trace_dir}": str(run_dir)}.items():
        argv = [arg.replace(key, value) for arg in argv]
    return argv


def _load_tasks(run_dir: Path, timeout_sec: int) -> list[dict]:
    if not TASKS_FILE.is_file():
        return []
    tasks = json.loads(TASKS_FILE.read_text(encoding="utf-8"))
    if not isinstance(tasks, list):
        raise ValueError("tasks.json must be a list")
    seen = set()
    for task in tasks:
        task_id = task.get("task_id") if isinstance(task, dict) else None
        if not isinstance(task_id, str) or re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", task_id) is None or task_id in seen:
            raise ValueError("task_id must be unique and contain only letters, digits, underscores, or hyphens")
        seen.add(task_id)
        _task_command(task, run_dir)
        task_process.positive_timeout(task.get("timeout_sec", timeout_sec))
    return tasks


def run_behavioral_tasks(run_dir: Path, timeout_sec: int = 120) -> dict[str, float]:
    """Run configured tasks; failures retain logs and score zero without aborting."""
    task_scores = {}
    for task in _load_tasks(run_dir, timeout_sec):
        task_id = task["task_id"]
        command = _task_command(task, run_dir)
        log_dir = run_dir / task_id
        result = task_process.run_process(command, ROOT, task.get("timeout_sec", timeout_sec), log_dir)
        task_scores[task_id] = 1.0 if task_process.passed(result) else 0.0
        result["log_dir"] = str(log_dir)
        (run_dir / f"trace_{task_id}.log").write_text(json.dumps(result, indent=2), encoding="utf-8")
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


def evaluate_candidate(candidate: str, errors: list[str]) -> int:
    TRACES_DIR.mkdir(parents=True, exist_ok=True)
    run_dir = TRACES_DIR / f"{time.time_ns()}_{candidate}"
    run_dir.mkdir(parents=True, exist_ok=True)

    static_score = 1.0 if not errors else 0.0
    task_scores = {}
    if static_score == 1.0:
        try:
            task_scores = run_behavioral_tasks(run_dir)
        except (OSError, ValueError) as exc:
            errors.append(f"BEHAVIORAL_TASK_CONFIG: {exc}")

    task_vector = {"__static_architecture__": static_score, **task_scores}
    avg_score = round(sum(task_vector.values()) / len(task_vector), 4)

    trace_payload = {
        "candidate_id": candidate,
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
    passed = all(score == 1.0 for score in task_scores.values())
    print(
        f"[{'PASS' if passed else 'FAIL'}] Candidate '{candidate}' (hash={trace_payload['harness_hash']}) "
        f"| avg_score={avg_score} | pareto_frontier_size={len(frontier)} "
        f"| traces -> {run_dir.relative_to(ROOT)}"
    )
    return 0 if passed else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Locked Evaluator & GEPA Pareto Tracker")
    parser.add_argument("--candidate", default="baseline", help="Candidate identifier")
    parser.add_argument("--check-only", action="store_true", help="Run static validation without writing traces or Pareto data")
    args = parser.parse_args()

    errors = validate_static_architecture()
    if not args.check_only:
        return evaluate_candidate(args.candidate, errors)
    if errors:
        for err in errors:
            print(f"[FAIL] {err}", file=sys.stderr)
        return 1
    print(f"[PASS] Static architecture verified (hash={compute_harness_hash()})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

