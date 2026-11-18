"""Routing and retrieval for the optional Rust source-inspection pack."""

import json
import os
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from test_template_validation import REPO_ROOT, load_script

REGISTRY = REPO_ROOT / '.harness/gates/decision-gates.json'
CONFIG = json.loads(REGISTRY.read_text(encoding='utf-8'))
CONDITIONS = CONFIG['gates']['prompt_skill_router']['conditions']
PACK_ID = 'rust-source-inspection'
SPECIALIST = f'.harness/specialists/{PACK_ID}.md'
MANUAL = f'.context/references/{PACK_ID}/crate-inspection.md'


@unittest.skipUnless(any(item['id'] == PACK_ID for item in CONDITIONS),
                     'Optional Rust source-inspection pack is not registered')
class RustSourceInspectionSpecialistTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.routing = load_script('rust_inspection_routing', REPO_ROOT / '.harness/gates/routing.py')
        cls.gate = load_script('rust_inspection_gate', REPO_ROOT / '.harness/gates/run_gate.py')

    def matched(self, prompt):
        with patch.dict(os.environ, {}, clear=True):
            scores = self.gate.classify_predicates(prompt, CONDITIONS)
        threshold = CONFIG['gates']['prompt_skill_router']['threshold']
        return {name for name, score in scores.items() if score >= threshold}

    def test_crate_integration_prompts_route_to_the_pack(self):
        prompts = (
            'Use cargo metadata to locate the dependency override.',
            'Inspect the resolved crate before changing callback bounds.',
            'Explain why the Rust trait method is not available with this target.',
            'Trace cargo features enabling the SDK subscription module.',
            'Inspect generated Rust bindings for the handle lifetime.',
        )
        for prompt in prompts:
            with self.subTest(prompt=prompt):
                self.assertIn(PACK_ID, self.matched(prompt))
                recommendation = self.routing.recommend(REPO_ROOT, prompt)
                self.assertEqual(recommendation['specialist'], SPECIALIST)
                self.assertEqual(recommendation['cold_memory'], MANUAL)

    def test_rust_files_and_unrelated_integrations_do_not_load_the_pack(self):
        prompts = (
            'Rename a helper in src/lib.rs.',
            'Format the Rust workspace.',
            'Update the package description in Cargo.toml.',
            'Implement a parser in Rust.',
            'Inspect node_modules for the installed package implementation.',
            'Fix a callback in src/app.ts.',
            'Add a feature flag for the navigation menu.',
        )
        for prompt in prompts:
            with self.subTest(prompt=prompt):
                self.assertNotIn(PACK_ID, self.matched(prompt))
                self.assertNotEqual(self.routing.recommend(REPO_ROOT, prompt)['specialist'],
                                    SPECIALIST)

    def test_integration_bug_loads_inspection_and_debugger(self):
        prompt = 'Debug the Rust callback crash during subscription teardown.'
        matches = self.matched(prompt)
        self.assertIn(PACK_ID, matches)
        self.assertIn('grounded-prm-debugger', matches)
        self.assertEqual(self.routing.recommend(REPO_ROOT, prompt)['specialist'], SPECIALIST)

    def test_registered_manual_is_searchable_without_becoming_a_subsystem(self):
        server = SimpleNamespace(tool=lambda: lambda function: function)
        stub = SimpleNamespace(FastMCP=lambda name: server)
        with patch.dict('sys.modules', {'mcp.server.fastmcp': stub}):
            context = load_script('rust_inspection_context', REPO_ROOT / '.context/mcp_context_server.py')
        paths = {item['path'].replace('\\', '/')
                 for item in context.find_relevant_context('crate manifest_path callback handoff')}
        self.assertIn(MANUAL, paths)
        self.assertNotIn(MANUAL, {item['path'].replace('\\', '/')
                                  for item in context.list_subsystems()})


if __name__ == '__main__':
    unittest.main()
