"""Prepare isolated skill tasks or grade their observable results with Node."""

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


EVAL_ROOT = Path(__file__).resolve().parent
REPO_ROOT = EVAL_ROOT.parents[2]
CASES = json.loads((EVAL_ROOT / "cases.json").read_text(encoding="utf-8"))

_spec = importlib.util.spec_from_file_location("skill_task_process", REPO_ROOT / ".autoresearch/task_process.py")
task_process = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(task_process)


def prepare():
    root = Path(tempfile.mkdtemp(prefix="typescript-browser-eval-"))
    tasks = []
    for case in CASES:
        workspace = root / case["id"]
        shutil.copytree(EVAL_ROOT / "fixtures" / case["id"], workspace)
        request = (
            f"Load and apply the Tier 2 specialist at {REPO_ROOT / '.harness/specialists/typescript-browser-apps.md'}.\n\n"
            f"Work only in {workspace}.\n\n{case['request']}\n\n"
            "Use the workspace's files and the skill's instructions as input. "
            "Keep evaluation harnesses and other workspaces outside your investigation. "
            "Finish with the changes, checks run, and any limitations.\n"
        )
        (workspace / "REQUEST.md").write_text(request, encoding="utf-8")
        tasks.append({"id": case["id"], "workspace": str(workspace), "request": request})
    print(json.dumps({"root": str(root), "tasks": tasks}, indent=2))


def grade(workspace, case_id):
    if not (workspace / "package.json").is_file():
        raise SystemExit(f"Not an evaluation workspace: {workspace}")
    node = shutil.which("node")
    if node is None:
        raise SystemExit("Node with TypeScript type stripping is required.")
    env = {**os.environ, "EVAL_WORKSPACE": str(workspace)}
    result = subprocess.run(
        [node, "--experimental-strip-types", "--test", "--test-timeout=10000",
         str(EVAL_ROOT / "checks" / f"{case_id}.test.mjs")],
        cwd=workspace,
        env=env,
        check=False,
        timeout=30,
    )
    raise SystemExit(result.returncode)


def load_runner(path):
    config = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(config, dict):
        raise ValueError("Runner config must be an object")
    task_process.validate_argv(config.get("argv"))
    task_process.positive_timeout(config.get("timeout_sec", 600))
    return config


def stage_guidance(workspace):
    specialist = Path(".harness/specialists/typescript-browser-apps.md")
    references = Path(".context/references/typescript-browser-apps")
    # Resolve against the checkout, never the calling process's current directory.
    sources = [specialist, *sorted(path.relative_to(REPO_ROOT) for path in (REPO_ROOT / references).glob("*.md"))]
    digest = hashlib.sha256()
    for relative in sources:
        target = workspace / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        data = (REPO_ROOT / relative).read_bytes()
        target.write_bytes(data)
        digest.update(relative.as_posix().encode("utf-8") + b"\0" + data)
    (workspace / ".context/architecture.l1-l3.md").write_text(
        "# Evaluation fixture architecture\n\nThe fixture source and task request define this synthetic project's boundaries.\n"
        "Inspect those files for state authority and existing APIs. No application architecture is inherited.\n", encoding="utf-8",
    )
    (workspace / ".context/plan.md").write_text(
        "# Evaluation task\n\nApply REQUEST.md, verify changes with fixture-local checks, and report limitations.\n", encoding="utf-8",
    )
    return specialist, digest.hexdigest()


def headless(case_id, runner_path, output):
    config = load_runner(runner_path)
    output.mkdir(parents=True, exist_ok=False)
    case = next(case for case in CASES if case["id"] == case_id)
    workspace = Path(tempfile.mkdtemp(prefix=f"browser-eval-{case_id}-")) / "workspace"
    shutil.copytree(EVAL_ROOT / "fixtures" / case_id, workspace)
    specialist, skill_hash = stage_guidance(workspace)
    request = (
        f"Load and apply {specialist.as_posix()} and the relevant references in this workspace.\n"
        f"Work only in {workspace}.\n\n{case['request']}\n\n"
        "Use only this fixture and its supplied guidance. Evaluation checks and prior solutions are outside your input. "
        "Finish with changes, checks run, and limitations.\n"
    )
    request_file = workspace / "REQUEST.md"
    request_file.write_text(request, encoding="utf-8")
    substitutions = {"{workspace}": str(workspace), "{request_file}": str(request_file)}
    argv = config["argv"]
    for key, value in substitutions.items():
        argv = [arg.replace(key, value) for arg in argv]
    solver = task_process.run_process(argv, workspace, config.get("timeout_sec", 600), output / "solver", request)
    grader = None
    if task_process.passed(solver):
        grader = task_process.run_process(
            [sys.executable, str(EVAL_ROOT / "run.py"), "grade", case_id, str(workspace)],
            workspace, 35, output / "grader",
        )
    score = 1.0 if grader is not None and task_process.passed(grader) else 0.0
    result = {
        "case": case_id, "workspace": str(workspace), "skill_hash": skill_hash,
        "runner": config, "solver": solver, "grader": grader, "score": score,
    }
    (output / "result.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))
    return 0 if score == 1.0 else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("prepare", help="Create fresh workspaces outside the checkout")
    grader = commands.add_parser("grade", help="Run checks against a completed workspace")
    grader.add_argument("case", choices=[case["id"] for case in CASES])
    grader.add_argument("workspace", type=Path)
    runner = commands.add_parser("headless", help="Solve one fresh fixture with a configured agent, then grade it")
    runner.add_argument("case", choices=[case["id"] for case in CASES])
    runner.add_argument("--runner", required=True, type=Path, help="JSON argv and timeout_sec; request is sent on stdin")
    runner.add_argument("--output", required=True, type=Path, help="New directory for result metadata and raw logs")
    args = parser.parse_args()
    if args.command == "prepare":
        prepare()
    elif args.command == "grade":
        grade(args.workspace.resolve(), args.case)
    else:
        try:
            return headless(args.case, args.runner.resolve(), args.output.resolve())
        except (OSError, ValueError) as exc:
            parser.error(str(exc))


if __name__ == "__main__":
    raise SystemExit(main())
