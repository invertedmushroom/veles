from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit


REPO_ROOT = Path(__file__).resolve().parents[1]
EVALUATOR_PATH = Path(".autoresearch/prepare_and_eval.py")
TOOLING_FILES = (
    Path(".harness/tools/ast-grep.md"),
    Path(".harness/gates/decision-gates.json"),
    Path(".harness/gates/run_gate.py"),
    Path(".context/subsystems/tooling.md"),
)


def load_script(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class StaticValidationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="three-validation-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "repo"
        self.module = load_script("evaluator_under_test", REPO_ROOT / EVALUATOR_PATH)
        required = [path.relative_to(REPO_ROOT) for path in self.module.REQUIRED_FILES]
        paths = set(required) | set(TOOLING_FILES) | {
            EVALUATOR_PATH, Path("AGENTS.md"), Path("CLAUDE.md")
        }
        for relative in paths:
            destination = self.root / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(REPO_ROOT / relative, destination)
        self.module.ROOT = self.root
        self.module.REQUIRED_FILES = [self.root / path for path in required]
        self.gates_path = self.root / ".harness/gates/decision-gates.json"
        self.gates_config = json.loads(self.gates_path.read_text(encoding="utf-8"))

    def snapshot(self):
        return {
            str(path.relative_to(self.root)): path.read_bytes()
            for path in self.root.rglob("*") if path.is_file()
        }

    def run_evaluator(self, *args: str):
        env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
        return subprocess.run(
            [sys.executable, str(self.root / EVALUATOR_PATH), *args],
            cwd=self.root,
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            timeout=15,
            check=False,
        )

    def test_valid_template_passes(self):
        self.assertEqual(self.module.validate_static_architecture(), [])

    def test_empty_design_lore_is_valid(self):
        (self.root / ".context/design-lore-taxonomy.json").write_text("[]\n", encoding="utf-8")
        before = self.snapshot()
        self.assertEqual(self.module.validate_static_architecture(), [])
        result = self.run_evaluator("--check-only")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.snapshot(), before)

    def test_invalid_design_lore_is_rejected(self):
        path = self.root / ".context/design-lore-taxonomy.json"
        for value in ("", "{broken", "{}", "null"):
            with self.subTest(value=value):
                path.write_text(value, encoding="utf-8")
                errors = self.module.validate_static_architecture()
                self.assertTrue(any(error.startswith("INVALID_DESIGN_LORE") for error in errors), errors)

    def test_missing_design_lore_is_rejected(self):
        (self.root / ".context/design-lore-taxonomy.json").unlink()
        errors = self.module.validate_static_architecture()
        self.assertTrue(any("MISSING_REQUIRED_FILE" in error and "design-lore" in error for error in errors), errors)

    def test_short_required_markdown_is_rejected(self):
        (self.root / ".context/subsystems/tooling.md").write_text("# TODO\n", encoding="utf-8")
        errors = self.module.validate_static_architecture()
        self.assertTrue(any("EMPTY_OR_STUB_FILE" in error and "tooling.md" in error for error in errors), errors)

    def test_tooling_files_are_required(self):
        for relative in TOOLING_FILES:
            with self.subTest(path=str(relative)):
                path = self.root / relative
                original = path.read_bytes()
                path.unlink()
                try:
                    errors = self.module.validate_static_architecture()
                    self.assertTrue(any("MISSING_REQUIRED_FILE" in error for error in errors), errors)
                finally:
                    path.write_bytes(original)

    def test_missing_mirrors_are_rejected(self):
        for name in ("AGENTS.md", "CLAUDE.md"):
            with self.subTest(mirror=name):
                path = self.root / name
                original = path.read_bytes()
                path.unlink()
                try:
                    self.assertIn(
                        f"MISSING_CONSTITUTION_MIRROR: {name}",
                        self.module.validate_static_architecture(),
                    )
                finally:
                    path.write_bytes(original)

    def test_mirror_drift_is_rejected(self):
        for name in ("AGENTS.md", "CLAUDE.md"):
            with self.subTest(mirror=name):
                path = self.root / name
                original = path.read_bytes()
                path.write_bytes(original + b"\nChanged independently.\n")
                try:
                    errors = self.module.validate_static_architecture()
                    self.assertIn(f"CONSTITUTION_DRIFT: {name} differs from CONSTITUTION.md", errors)
                finally:
                    path.write_bytes(original)

    def test_invalid_injection_paths_are_rejected(self):
        outside = Path(self.temp.name) / "outside.md"
        outside.write_text("Outside the repository.\n", encoding="utf-8")
        cases = (
            None, "", "   ", 42, ".harness", ".harness/missing.md",
            "../outside.md", str(self.root / ".harness/tools/ast-grep.md"),
        )
        for value in cases:
            with self.subTest(inject_path=value):
                config = json.loads(json.dumps(self.gates_config))
                config["gates"]["prompt_skill_router"]["conditions"][0]["inject_path"] = value
                self.gates_path.write_text(json.dumps(config), encoding="utf-8")
                errors = self.module.validate_static_architecture()
                self.assertTrue(any("BROKEN_GATE_INJECT_PATH" in error for error in errors), errors)

    def test_invalid_gate_json_is_rejected(self):
        self.gates_path.write_text("{not-json}", encoding="utf-8")
        errors = self.module.validate_static_architecture()
        self.assertTrue(any("INVALID_DECISION_GATES_JSON" in error for error in errors), errors)

    def test_invalid_gate_configuration_is_rejected(self):
        for value in ([], {"gates": {}}, {"gates": {"prompt_skill_router": {"conditions": {}}}}):
            with self.subTest(config=value):
                self.gates_path.write_text(json.dumps(value), encoding="utf-8")
                errors = self.module.validate_static_architecture()
                self.assertTrue(any("INVALID_DECISION_GATES" in error for error in errors), errors)

    def test_check_only_creates_no_files(self):
        before = self.snapshot()
        result = self.run_evaluator("--check-only")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("[PASS]", result.stdout)
        self.assertEqual(self.snapshot(), before)
        self.assertFalse((self.root / ".autoresearch/traces").exists())
        self.assertFalse((self.root / ".autoresearch/pareto_frontier.json").exists())

    def test_check_only_preserves_existing_evaluation_outputs(self):
        trace = self.root / ".autoresearch/traces/previous/eval_trace.json"
        trace.parent.mkdir(parents=True)
        trace.write_text('{"preserve": true}\n', encoding="utf-8")
        frontier = self.root / ".autoresearch/pareto_frontier.json"
        frontier.write_text('[{"preserve": true}]\n', encoding="utf-8")
        before = self.snapshot()
        result = self.run_evaluator("--check-only", "--candidate", "must-not-be-recorded")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.snapshot(), before)

    def test_failed_check_only_also_creates_no_files(self):
        (self.root / "AGENTS.md").unlink()
        before = self.snapshot()
        result = self.run_evaluator("--check-only")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("MISSING_CONSTITUTION_MIRROR: AGENTS.md", result.stderr)
        self.assertEqual(self.snapshot(), before)

    def test_normal_evaluation_still_records_trace_and_frontier(self):
        result = self.run_evaluator("--candidate", "regression-test")
        self.assertEqual(result.returncode, 0, result.stderr)
        traces = list((self.root / ".autoresearch/traces").glob("*/eval_trace.json"))
        self.assertEqual(len(traces), 1)
        record = json.loads(traces[0].read_text(encoding="utf-8"))
        self.assertEqual(record["candidate_id"], "regression-test")
        self.assertEqual(record["task_vector"]["__static_architecture__"], 1.0)
        frontier = json.loads((self.root / ".autoresearch/pareto_frontier.json").read_text(encoding="utf-8"))
        self.assertEqual(frontier[0]["candidate_id"], "regression-test")


class ProviderUrlTests(unittest.TestCase):
    def setUp(self):
        self.module = load_script("gate_runner_under_test", REPO_ROOT / ".harness/gates/run_gate.py")

    def exercise_provider(self, provider: str, operation: str, override: str | None = None):
        if provider == "jev":
            env = {"JEV_API_KEY": "test-key"}
            expected = "https://api.typesafe.ai/v1/jev/decide"
            url_variable = "JEV_API_URL"
        else:
            env = {"OPENAI_API_KEY": "test-key"}
            expected = "https://api.openai.com/v1/decisions"
            url_variable = "OPENAI_DECISIONS_URL"
        if override:
            env[url_variable] = expected = override
        probabilities = {"complete": 0.95, "pending": 0.05}
        if operation == "predicates":
            probabilities = {"debugger": 0.91} if provider == "jev" else {"true": 0.91, "false": 0.09}
        response_body = {"probabilities": probabilities}
        if provider == "openai":
            answer = {
                "type": "choice", "name": "classification", "choice": "complete", "confidence": 0.95,
                "probabilities": [{"value": name, "probability": probability} for name, probability in probabilities.items()],
            }
            if operation == "predicates":
                answer = {"type": "predicate", "name": "debugger", "probability": 0.91}
            response_body = {"answers": [answer]}
        with patch.dict(os.environ, env, clear=True), patch.object(self.module.urllib.request, "urlopen") as request:
            response = request.return_value.__enter__.return_value
            response.read.return_value = json.dumps(response_body).encode("utf-8")
            if operation == "choice":
                result = self.module.classify_choice("Work complete.", "Outcome?", ["complete", "pending"])
                self.assertEqual(result["top_choice"], "complete")
            else:
                result = self.module.classify_predicates("Debug a crash.", [{"id": "debugger", "condition": "A bug report."}])
                self.assertEqual(result["debugger"], 0.91)
            self.assertEqual(request.call_count, 1)
            http_request = request.call_args.args[0]
            self.assertEqual(http_request.full_url, expected)
            self.assertEqual(http_request.type, "https")
            self.assertEqual(http_request.get_method(), "POST")

    def test_all_provider_defaults_are_plain_https_urls(self):
        for provider in ("jev", "openai"):
            for operation in ("choice", "predicates"):
                with self.subTest(provider=provider, operation=operation):
                    self.exercise_provider(provider, operation)

    def test_provider_url_overrides_are_preserved(self):
        for provider in ("jev", "openai"):
            for operation in ("choice", "predicates"):
                with self.subTest(provider=provider, operation=operation):
                    self.exercise_provider(provider, operation, "https://classifier.example.test/custom")

    def test_schema_is_a_plain_https_uri(self):
        config = json.loads((REPO_ROOT / ".harness/gates/decision-gates.json").read_text(encoding="utf-8"))
        parsed = urlsplit(config["$schema"])
        self.assertEqual(parsed.scheme, "https")
        self.assertEqual(parsed.netloc, "typesafe.ai")


if __name__ == "__main__":
    unittest.main()
