"""Run bounded evaluation commands and retain output, including launch failures."""

import os
from pathlib import Path
import signal
import subprocess
import time


def validate_argv(argv):
    if not isinstance(argv, list) or not argv:
        raise ValueError("argv must be a non-empty list of non-empty strings")
    for arg in argv:
        if not isinstance(arg, str) or not arg.strip() or "\0" in arg:
            raise ValueError("argv elements must be non-empty strings without NUL characters")
    return argv


def positive_timeout(value):
    if type(value) is not int or not 1 <= value <= 86400:
        raise ValueError("timeout_sec must be an integer between 1 and 86400")
    return value


def stop_process_tree(process):
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/PID", str(process.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False, timeout=10,
            )
        except (OSError, subprocess.TimeoutExpired):
            pass  # Still stop the immediate process when tree termination is unavailable.
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    if process.poll() is None:
        process.kill()
    process.wait()


def run_process(command, cwd, timeout_sec, log_dir, input_text=None):
    """An argv list bypasses the shell; strings retain legacy task shell semantics."""
    positive_timeout(timeout_sec)
    log_dir = Path(log_dir)
    log_dir.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    result = {"command": command, "status": "completed", "returncode": None}
    with (log_dir / "stdout.log").open("wb") as stdout, (log_dir / "stderr.log").open("wb") as stderr:
        try:
            process = subprocess.Popen(
                command, cwd=cwd, shell=isinstance(command, str),
                stdin=subprocess.PIPE if input_text is not None else subprocess.DEVNULL,
                stdout=stdout, stderr=stderr, start_new_session=os.name != "nt",
                creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0,
                env={**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"},
            )
        except (OSError, ValueError) as exc:
            stderr.write(str(exc).encode("utf-8", errors="replace"))
            result["status"] = "launch_error"
        else:
            try:
                process.communicate(None if input_text is None else input_text.encode("utf-8"), timeout=timeout_sec)
            except subprocess.TimeoutExpired:
                stop_process_tree(process)
                result["status"] = "timed_out"
            result["returncode"] = process.returncode
    result["elapsed_sec"] = round(time.monotonic() - started, 3)
    return result


def passed(result):
    return result["status"] == "completed" and result["returncode"] == 0
