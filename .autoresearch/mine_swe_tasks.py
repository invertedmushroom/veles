#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Automated Task Miner (SWE-smith + CRBugBench SZZ Pipeline).
Mines git commit history for verifiable bug-fix commits that include both
implementation changes and test updates, emitting `.autoresearch/tasks.json`
for outer-loop GEPA / Meta-Harness skill optimization.
"""
from __future__ import annotations
import argparse
import json
import math
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TASKS_FILE = ROOT / ".autoresearch" / "tasks.json"

FIX_KEYWORDS = re.compile(r"\b(fix|bug|regress|defect|resolve|patch|crash|race|leak)\b", re.IGNORECASE)
TEST_PATH_RE = re.compile(r"(test|spec|evals|checks|_test\.|\.test\.|\.spec\.)", re.IGNORECASE)


def git(*args: str) -> str:
    res = subprocess.run(
        ["git", "-C", str(ROOT), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    return res.stdout.strip()


def is_test_file(path: str) -> bool:
    return bool(TEST_PATH_RE.search(path))


def mine_commits(max_commits: int, max_tasks: int) -> list[dict]:
    log_out = git("log", f"-n{max_commits}", "--no-merges", "--format=%H|%P|%s")
    if not log_out:
        return []

    tasks: list[dict] = []
    for line in log_out.splitlines():
        parts = line.split("|", 2)
        if len(parts) != 3:
            continue
        fix_sha, parent_sha, subject = parts
        if not parent_sha or " " in parent_sha:
            continue
        if not FIX_KEYWORDS.search(subject):
            continue

        changed_files_out = git("diff-tree", "--no-commit-id", "--name-only", "-r", fix_sha)
        changed_files = [f for f in changed_files_out.splitlines() if f.strip()]
        if not changed_files:
            continue

        test_files = [f for f in changed_files if is_test_file(f)]
        src_files = [f for f in changed_files if not is_test_file(f) and not f.endswith(".md")]

        # SWE-smith / CRBugBench criterion: requires both a source fix and a verifiable test delta
        if not test_files or not src_files:
            continue

        numstat_out = git("diff", "--numstat", parent_sha, fix_sha)
        total_lines = 0
        for stat_line in numstat_out.splitlines():
            cols = stat_line.split("\t")
            if len(cols) >= 2 and cols[0].isdigit() and cols[1].isdigit():
                total_lines += int(cols[0]) + int(cols[1])

        extensions = sorted({Path(f).suffix or "no_ext" for f in changed_files})
        log_lines = round(math.log1p(total_lines), 3)

        # SZZ blame trace: find which prior commit last touched the modified source lines
        inducing_commits: set[str] = set()
        for src in src_files[:3]:
            blame_out = git("log", "-n", "1", "--format=%H", parent_sha, "--", src)
            if blame_out:
                inducing_commits.add(blame_out)

        task_id = f"SWE-{fix_sha[:8]}"
        tasks.append({
            "task_id": task_id,
            "subject": subject,
            "fix_commit": fix_sha,
            "buggy_parent_commit": parent_sha,
            "szz_inducing_candidates": sorted(inducing_commits),
            "src_files": src_files,
            "test_files": test_files,
            "crbugbench_risk_features": {
                "total_changed_lines": total_lines,
                "log_changed_lines": log_lines,
                "diff_heterogeneity_extensions": extensions,
                "extension_count": len(extensions),
                "is_high_heterogeneity": len(extensions) >= 3,
            },
            "test_command": None,  # Populated per project runner (e.g., "pytest", "cargo test", "npm test")
        })
        if len(tasks) >= max_tasks:
            break

    return tasks


def main() -> int:
    parser = argparse.ArgumentParser(description="Mine verifiable SWE-smith / CRBugBench tasks from git history")
    parser.add_argument("--max-commits", type=int, default=500, help="Number of git commits to scan")
    parser.add_argument("--max-tasks", type=int, default=25, help="Maximum tasks to emit into D_pareto")
    parser.add_argument("--default-test-cmd", default="", help="Default test runner command to attach to tasks")
    args = parser.parse_args()

    tasks = mine_commits(args.max_commits, args.max_tasks)
    if args.default_test_cmd:
        for t in tasks:
            t["test_command"] = args.default_test_cmd

    TASKS_FILE.parent.mkdir(parents=True, exist_ok=True)
    TASKS_FILE.write_text(json.dumps(tasks, indent=2), encoding="utf-8")
    print(f"[SWE-smith Miner] Extracted {len(tasks)} verifiable bug-fix tasks -> {TASKS_FILE.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

