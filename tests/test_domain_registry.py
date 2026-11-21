from __future__ import annotations

import inspect
from io import StringIO
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from test_template_validation import REPO_ROOT, load_script


class DomainRegistryTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="domain-registry-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.registry = load_script("domain_registry", REPO_ROOT / ".harness/gates/routing.py")
        self.fallback = {
            "id": "solver", "condition": "Implement a feature.", "keywords": ["implement"],
            "inject_path": ".harness/specialists/cmcts-solver.md",
            "cold_memory": ".context/architecture.l1-l3.md", "fallback": True,
            "paradigm": "CHUNKED_SYMBOLISM",
        }
        self.domain = {
            "id": "ownership-domain", "condition": "Resolve borrow checker boundaries.",
            "keywords": ["borrow checker"], "globs": ["crates/**/*.rs"], "priority": 100,
            "inject_path": ".harness/specialists/ownership.md",
            "cold_memory": ".context/references/ownership/main.md",
            "references": [".context/references/ownership/async.md"],
            "paradigm": "EXPERT_LEXICON",
        }
        self.conditions = [self.fallback, self.domain]
        self.write_registry()

    def write_registry(self):
        path = self.root / ".harness/gates/decision-gates.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"gates": {"prompt_skill_router": {"conditions": self.conditions}}}), encoding="utf-8")

    def context_server(self):
        server = SimpleNamespace(tool=lambda: lambda function: function)
        stub = SimpleNamespace(FastMCP=lambda name: server)
        with patch.dict("sys.modules", {"mcp.server.fastmcp": stub}):
            module = load_script("context_registry_test", REPO_ROOT / ".context/mcp_context_server.py")
        module.REPO_ROOT = self.root
        module.CONTEXT_DIR = self.root / ".context"
        module.SUBSYSTEMS_DIR = module.CONTEXT_DIR / "subsystems"
        module.LORE_FILE = module.CONTEXT_DIR / "design-lore-taxonomy.json"
        module.SYMPTOM_FILE = module.CONTEXT_DIR / "symptom-cause-fix.md"
        return module

    def test_new_domain_routes_by_keywords_without_python_changes(self):
        result = self.registry.recommend(self.root, "Debug a borrow checker error")
        self.assertEqual(result["specialist"], self.domain["inject_path"])
        self.assertEqual(result["cold_memory"], self.domain["cold_memory"])
        self.assertEqual(result["paradigm"], "EXPERT_LEXICON")
        self.assertEqual(self.context_server().suggest_agent("borrow checker"), result)

    def test_paths_match_registered_globs_on_windows_and_posix(self):
        for signal in ("crates/core/src/lib.rs", "Review `crates/core/src/lib.rs`.", r"crates\core\src\lib.rs"):
            with self.subTest(signal=signal):
                self.assertTrue(self.registry.matches(signal, self.domain))
                self.assertEqual(self.registry.offline_score(signal, self.domain), 1.0)
                self.assertEqual(self.registry.recommend(self.root, signal)["specialist"], self.domain["inject_path"])

    def test_leading_globstar_matches_root_and_nested_paths(self):
        self.domain.update(keywords=[], globs=["**/artifact.rule"])
        self.write_registry()
        for signal in ("artifact.rule", "nested/artifact.rule", "deep/nested/artifact.rule", r"nested\artifact.rule", "Review `ARTIFACT.RULE`."):
            with self.subTest(signal=signal):
                self.assertTrue(self.registry.matches(signal, self.domain))
                self.assertEqual(self.registry.offline_score(signal, self.domain), 1.0)
                self.assertEqual(self.context_server().suggest_agent(signal)["specialist"], self.domain["inject_path"])
        for signal in ("artifacts.rule", "nested/artifact.rules", "unrelated.txt"):
            with self.subTest(signal=signal):
                self.assertFalse(self.registry.matches(signal, self.domain))

    def test_unrelated_substrings_use_registered_fallback(self):
        self.assertFalse(self.registry.matches("borrow checkers", self.domain))
        self.assertEqual(self.registry.recommend(self.root, "plain prose")["specialist"], self.fallback["inject_path"])

    def test_priority_and_configuration_order_resolve_single_recommendation(self):
        self.fallback.update(keywords=["borrow checker"], priority=101)
        self.write_registry()
        self.assertEqual(self.registry.recommend(self.root, "borrow checker")["specialist"], self.fallback["inject_path"])
        self.domain["priority"] = 101
        self.write_registry()
        self.assertEqual(self.registry.recommend(self.root, "borrow checker")["specialist"], self.fallback["inject_path"])

    def test_removing_registration_removes_recommendation(self):
        self.conditions.remove(self.domain)
        self.write_registry()
        self.assertEqual(self.registry.recommend(self.root, "borrow checker")["specialist"], self.fallback["inject_path"])

    def test_invalid_metadata_is_rejected(self):
        for field, value in (("keywords", "text"), ("globs", [42]), ("references", "path"), ("priority", True), ("fallback", 1), ("paradigm", "unknown")):
            with self.subTest(field=field):
                original = dict(self.domain)
                self.domain[field] = value
                self.write_registry()
                with self.assertRaises(ValueError):
                    self.registry.read_conditions(self.root)
                self.domain.clear()
                self.domain.update(original)

    def test_duplicate_ids_and_fallbacks_are_rejected(self):
        self.conditions.append(dict(self.domain))
        self.write_registry()
        with self.assertRaises(ValueError):
            self.registry.read_conditions(self.root)
        self.conditions.pop()
        self.domain["fallback"] = True
        self.write_registry()
        with self.assertRaises(ValueError):
            self.registry.read_conditions(self.root)

    def test_reference_search_is_separate_from_subsystem_listing(self):
        for relative in (self.domain["cold_memory"], *self.domain["references"], ".context/references/unregistered.md"):
            path = self.root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("# Ownership guidance\nBorrow checker ownership rules.\n", encoding="utf-8")
        subsystem = self.root / ".context/subsystems/tooling.md"
        subsystem.parent.mkdir(parents=True)
        subsystem.write_text("# Tooling\n@META subsystem=tooling\n", encoding="utf-8")
        module = self.context_server()
        self.assertEqual([item["subsystem"] for item in module.list_subsystems()], ["tooling"])
        matches = {item["path"].replace("\\", "/") for item in module.find_relevant_context("ownership")}
        self.assertEqual(matches, {self.domain["cold_memory"], *self.domain["references"]})
        self.conditions.remove(self.domain)
        self.write_registry()
        self.assertEqual(module.find_relevant_context("ownership"), [])

    def test_escaping_paths_and_invalid_registry_do_not_break_contract_lookup(self):
        self.domain["cold_memory"] = "../outside.md"
        self.write_registry()
        with self.assertRaises(ValueError):
            self.registry.registered_files(self.root)
        module = self.context_server()
        self.assertEqual(module.suggest_agent("borrow checker")["specialist"], ".harness/specialists/cmcts-solver.md")
        contract = self.root / ".context/subsystems/tooling.md"
        contract.parent.mkdir(parents=True)
        contract.write_text("# Tooling\nLocal contract lookup remains available.\n", encoding="utf-8")
        (self.root / ".harness/gates/decision-gates.json").write_text("{broken", encoding="utf-8")
        self.assertEqual(len(module.find_relevant_context("local contract")), 1)

    def test_directory_reference_does_not_break_contract_lookup(self):
        (self.root / self.domain["cold_memory"]).mkdir(parents=True)
        contract = self.root / ".context/subsystems/tooling.md"
        contract.parent.mkdir(parents=True)
        contract.write_text("# Tooling\nOwnership contract lookup.\n", encoding="utf-8")
        result = self.context_server().find_relevant_context("ownership")
        self.assertEqual([item["path"].replace("\\", "/") for item in result], [".context/subsystems/tooling.md"])

    def test_find_relevant_context_slices_symptom_rows_and_deep_markdown_sections(self):
        subsystem = self.root / ".context/subsystems/runtime.md"
        subsystem.parent.mkdir(parents=True, exist_ok=True)
        filler = "\n".join(f"- filler detail {idx}" for idx in range(55))
        subsystem.write_text(
            "# Runtime\n@META subsystem=runtime | globs=[\"crates/**/*.rs\"]\n\n"
            f"## Overview\n{filler}\n\n"
            "## Fencing Invariants\n!INVARIANT [LeaseFence]: Drop stale worker replies when generation mismatches.\n",
            encoding="utf-8",
        )
        symptom_file = self.root / ".context/symptom-cause-fix.md"
        filler_rows = "\n".join(
            f"| other/file_{idx}.rs | Noise symptom {idx} | Noise cause {idx} | Noise fix {idx} |"
            for idx in range(50)
        )
        symptom_file.write_text(
            "# Symptom-Cause-Fix Matrix\n\n"
            "| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |\n"
            "| :--- | :--- | :--- | :--- |\n"
            f"{filler_rows}\n"
            "| `crates/core/src/lib.rs` | `ERR_SANDBOX_DOWN` stalls worker retry | Missing worker endpoint | Mount protected worker |\n",
            encoding="utf-8",
        )
        module = self.context_server()
        runtime_hits = module.find_relevant_context("LeaseFence generation")
        self.assertTrue(runtime_hits)
        self.assertIn("LeaseFence", runtime_hits[0]["excerpt"])
        self.assertNotIn("filler detail 40", runtime_hits[0]["excerpt"])

        symptom_hits = module.find_relevant_context("ERR_SANDBOX_DOWN")
        self.assertTrue(symptom_hits)
        self.assertIn("ERR_SANDBOX_DOWN", symptom_hits[0]["excerpt"])
        self.assertNotIn("Noise symptom 10", symptom_hits[0]["excerpt"])

    def test_query_design_lore_supports_non_adjacent_multi_word_queries(self):
        lore_file = self.root / ".context/design-lore-taxonomy.json"
        lore_file.parent.mkdir(parents=True, exist_ok=True)
        lore_file.write_text(
            json.dumps([
                {
                    "lore_id": "DL-0001",
                    "subsystem": "SYS-UI",
                    "quality_tradeoff": "Isolated preview execution vs direct host DOM",
                    "chosen_decision": "Run untrusted artifacts inside a fenced sandbox iframe.",
                },
                {
                    "lore_id": "DL-0002",
                    "subsystem": "SYS-STORAGE",
                    "quality_tradeoff": "Compact snapshots vs write amplification",
                    "chosen_decision": "Store blobs by content hash.",
                },
            ]),
            encoding="utf-8",
        )
        hits = self.context_server().query_design_lore("preview sandbox")
        self.assertEqual([item["lore_id"] for item in hits], ["DL-0001"])

    def test_get_context_for_change_bundles_glob_subsystems_symptoms_lore_and_specialist(self):
        subsystem = self.root / ".context/subsystems/core-ownership.md"
        subsystem.parent.mkdir(parents=True, exist_ok=True)
        subsystem.write_text(
            "# Core Ownership\n"
            "@META subsystem=core-ownership | globs=[\"crates/**/*.rs\"]\n\n"
            "## Invariants\n!INVARIANT [LeaseGuard]: Keep lease alive until write settles.\n",
            encoding="utf-8",
        )
        (self.root / ".context/symptom-cause-fix.md").write_text(
            "| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |\n"
            "| :--- | :--- | :--- | :--- |\n"
            "| `crates/core/src/lib.rs` | `ERR_LEASE_LOST` on switch | Early release | Hold lease until settle |\n",
            encoding="utf-8",
        )
        (self.root / ".context/design-lore-taxonomy.json").write_text(
            json.dumps([
                {
                    "lore_id": "DL-0009",
                    "subsystem": "SYS-CORE",
                    "quality_tradeoff": "Concurrent lease stability vs early release",
                    "chosen_decision": "Hold lease until crates/core/src/lib.rs settles.",
                }
            ]),
            encoding="utf-8",
        )
        bundle = self.context_server().get_context_for_change(
            file_paths=["crates/core/src/lib.rs"],
            query="ERR_LEASE_LOST",
        )
        self.assertEqual(bundle["resolved_paths"], ["crates/core/src/lib.rs"])
        self.assertEqual(bundle["recommended_specialist"]["specialist"], self.domain["inject_path"])
        self.assertEqual([item["subsystem"] for item in bundle["subsystems"]], ["core-ownership"])
        self.assertEqual(bundle["subsystems"][0]["matched_by"], "glob")
        self.assertTrue(any("ERR_LEASE_LOST" in row["symptom"] for row in bundle["symptoms"]))
        self.assertEqual([item["lore_id"] for item in bundle["design_lore"]], ["DL-0009"])

    def test_prompt_hook_pushes_compact_tier3_pointers_only_for_file_or_error_signals(self):
        (self.root / ".context").mkdir(parents=True, exist_ok=True)
        (self.root / ".context/symptom-cause-fix.md").write_text(
            "| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |\n"
            "| :--- | :--- | :--- | :--- |\n"
            "| `crates/core/src/lib.rs` | `ERR_LEASE_LOST` on switch | Early release | Hold lease until settle |\n",
            encoding="utf-8",
        )
        (self.root / ".context/design-lore-taxonomy.json").write_text(
            json.dumps([
                {
                    "lore_id": "DL-0009",
                    "quality_tradeoff": "Concurrent lease stability",
                    "canonical_evidence": "crates/core/src/lib.rs",
                }
            ]),
            encoding="utf-8",
        )
        gate = load_script("run_gate_tier3_test", REPO_ROOT / ".harness/gates/run_gate.py")
        gate.ROOT = self.root
        trace = self.root / ".autoresearch/traces/test.jsonl"
        cfg = {
            "gates": {
                "prompt_skill_router": {
                    "mode": "active",
                    "threshold": 0.85,
                    "conditions": self.conditions,
                }
            }
        }
        clean_env = {
            k: v for k, v in os.environ.items()
            if k not in {"OPENAI_API_KEY", "JEV_API_KEY", "TYPESAFE_API_KEY"}
        }
        with patch.dict(os.environ, clean_env, clear=True):
            buf = StringIO()
            with patch("sys.stdout", buf):
                gate.handle_user_prompt_submit({"prompt": "hello"}, cfg, trace)
            self.assertEqual(buf.getvalue(), "")

            buf = StringIO()
            with patch("sys.stdout", buf):
                gate.handle_user_prompt_submit(
                    {"prompt": "Investigate ERR_LEASE_LOST in crates/core/src/lib.rs"},
                    cfg,
                    trace,
                )
            emitted = json.loads(buf.getvalue())
            ctx = emitted["hookSpecificOutput"]["additionalContext"]
            self.assertIn(".harness/specialists/ownership.md", ctx)
            self.assertIn("ERR_LEASE_LOST", ctx)
            self.assertIn("DL-0009", ctx)
            self.assertIn("get_context_for_change", ctx)

            cfg["gates"]["prompt_skill_router"]["mode"] = "shadow"
            buf = StringIO()
            with patch("sys.stdout", buf):
                gate.handle_user_prompt_submit(
                    {"prompt": "Investigate ERR_LEASE_LOST in crates/core/src/lib.rs"},
                    cfg,
                    trace,
                )
            self.assertEqual(buf.getvalue(), "")

    def test_parse_symptom_rows_preserves_escaped_pipes(self):
        cq = load_script("context_query_pipe_test", REPO_ROOT / ".harness/gates/context_query.py")
        symptom_file = self.root / ".context/symptom-cause-fix.md"
        symptom_file.parent.mkdir(parents=True, exist_ok=True)
        symptom_file.write_text(
            "| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |\n"
            "| :--- | :--- | :--- | :--- |\n"
            r"| `src/ui/preview-sandbox.ts` | Canvas sizes to `0x0` (`w \|\| 0`) | Hidden tab (`tab \|\| none`) | Guard with `clientWidth \|\| 800` and preserve trailing tail. |"
            "\n",
            encoding="utf-8",
        )
        rows = cq.parse_symptom_rows(symptom_file)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["symptom"], "Canvas sizes to `0x0` (`w || 0`)")
        self.assertEqual(rows[0]["cause"], "Hidden tab (`tab || none`)")
        self.assertIn("`clientWidth || 800`", rows[0]["fix"])
        self.assertTrue(rows[0]["fix"].endswith("preserve trailing tail."))

    def test_prompt_context_pointers_ranks_by_prompt_keywords_for_file_prompts(self):
        cq = load_script("context_query_rank_test", REPO_ROOT / ".harness/gates/context_query.py")
        symptom_file = self.root / ".context/symptom-cause-fix.md"
        symptom_file.parent.mkdir(parents=True, exist_ok=True)
        symptom_file.write_text(
            "| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |\n"
            "| :--- | :--- | :--- | :--- |\n"
            "| `src/kernel/runtime.ts` | Old timeout retry glitch | Stale cache | Clear timeout cache |\n"
            "| `src/kernel/runtime.ts` | Old read freshness issue | Cached digest | Check file revision |\n"
            "| `src/kernel/runtime.ts` | Folding savings undercount escaped args | Raw counter drift | Count retained folding deltas |\n"
            "| `src/ui/other.ts` | Unrelated folding layout glitch | CSS wrap | Fix layout |\n",
            encoding="utf-8",
        )
        pointers = cq.build_prompt_context_pointers(self.root, "fix folding bug in runtime.ts", limit=2)
        symptom_ptrs = [p for p in pointers if "symptom-cause-fix.md" in p]
        self.assertTrue(symptom_ptrs)
        self.assertIn("Folding savings undercount escaped args", symptom_ptrs[0])
        self.assertFalse(any("src/ui/other.ts" in p for p in symptom_ptrs))

    def test_path_extraction_ignores_prose_slashes_and_handles_anchors_and_absolute_paths(self):
        cq = load_script("context_query_path_test", REPO_ROOT / ".harness/gates/context_query.py")
        subsystem = self.root / ".context/subsystems/core-ownership.md"
        subsystem.parent.mkdir(parents=True, exist_ok=True)
        subsystem.write_text(
            "# Core Ownership\n@META subsystem=SYS-CORE | globs=[\"crates/**/*.rs\"]\n\n## Invariants\n!INVARIANT [Guard]: Hold lock.\n",
            encoding="utf-8",
        )
        (self.root / ".context/symptom-cause-fix.md").write_text(
            "| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |\n"
            "| :--- | :--- | :--- | :--- |\n"
            "| `crates/core/src/lib.rs` | `ERR_LEASE_LOST` on switch | Early release | Hold lease |\n",
            encoding="utf-8",
        )
        self.assertEqual(cq.extract_path_tokens("check read/write behavior in kernel/runtime", repo_root=self.root), [])
        self.assertEqual(cq.build_prompt_context_pointers(self.root, "compare push/pull vs preview/sandbox"), [])
        self.assertEqual(
            cq.extract_path_tokens("fix bug in lib.rs:316 and crates/core/src/lib.rs#L10-L20", repo_root=self.root),
            ["lib.rs", "crates/core/src/lib.rs"],
        )
        abs_target = str(self.root / "crates" / "core" / "src" / "lib.rs") + ":42"
        bundle = self.context_server().get_context_for_change(file_paths=[abs_target], query="ERR_LEASE_LOST")
        self.assertEqual(bundle["resolved_paths"], ["crates/core/src/lib.rs"])
        self.assertEqual(bundle["subsystems"][0]["matched_by"], "glob")

    def test_mcp_paths_are_posix_and_get_context_for_change_avoids_union_schema(self):
        subsystem = self.root / ".context/subsystems/core-ownership.md"
        subsystem.parent.mkdir(parents=True, exist_ok=True)
        subsystem.write_text(
            "# Core Ownership\n@META subsystem=SYS-CORE | globs=[\"crates/**/*.rs\"]\n\nOwnership rules.\n",
            encoding="utf-8",
        )
        module = self.context_server()
        listed = module.list_subsystems()
        self.assertEqual(listed[0]["path"], ".context/subsystems/core-ownership.md")
        found = module.find_relevant_context("ownership")
        self.assertEqual(found[0]["path"], ".context/subsystems/core-ownership.md")
        bundle = module.get_context_for_change(file_paths=["crates/core/src/lib.rs"])
        self.assertEqual(bundle["subsystems"][0]["path"], ".context/subsystems/core-ownership.md")
        sig = inspect.signature(module.get_context_for_change)
        self.assertEqual(sig.parameters["file_paths"].annotation, "list[str]")
        self.assertEqual(sig.parameters["file_paths"].default, ())
        omitted = module.get_context_for_change(query="ownership")
        self.assertEqual(omitted["resolved_paths"], [])
        captured = []
        annot_server = SimpleNamespace(tool=lambda annotations=None: (captured.append(annotations) or (lambda fn: fn)))
        annot_stub = SimpleNamespace(FastMCP=lambda name: annot_server)
        types_stub = SimpleNamespace(ToolAnnotations=lambda **kwargs: kwargs)
        with patch.dict("sys.modules", {"mcp.server.fastmcp": annot_stub, "mcp.types": types_stub}):
            load_script("context_annotations_test", REPO_ROOT / ".context/mcp_context_server.py")
        self.assertEqual(len(captured), 5)
        for item in captured:
            self.assertEqual(
                item,
                {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
            )

    def test_prompt_context_pointers_matches_design_lore_by_owning_subsystem_and_topic(self):
        cq = load_script("context_query_lore_test", REPO_ROOT / ".harness/gates/context_query.py")
        subsystem = self.root / ".context/subsystems/core-ownership.md"
        subsystem.parent.mkdir(parents=True, exist_ok=True)
        subsystem.write_text(
            "# Core Ownership\n@META subsystem=SYS-CORE | globs=[\"crates/**/*.rs\"]\n",
            encoding="utf-8",
        )
        (self.root / ".context/design-lore-taxonomy.json").write_text(
            json.dumps([
                {
                    "lore_id": "DL-0001",
                    "subsystem": "SYS-CORE",
                    "quality_tradeoff": "Storage snapshots vs write amplification",
                    "chosen_decision": "Content-addressed snapshots.",
                },
                {
                    "lore_id": "DL-0008",
                    "subsystem": "SYS-CORE",
                    "quality_tradeoff": "Bounded prompt folding vs raw counters",
                    "chosen_decision": "Measure folding savings on retained messages.",
                },
            ]),
            encoding="utf-8",
        )
        folding_ptrs = cq.build_prompt_context_pointers(self.root, "fix folding bug in crates/core/src/lib.rs")
        self.assertTrue(any("DL-0008" in p for p in folding_ptrs))
        typo_ptrs = cq.build_prompt_context_pointers(self.root, "fix typo in crates/core/src/lib.rs")
        self.assertFalse(any("DesignLore" in p for p in typo_ptrs))


if __name__ == "__main__":
    unittest.main()
