"""Routing, shared resources, and retrieval for the optional visual packs."""

import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from test_template_validation import REPO_ROOT, load_script

REGISTRY = REPO_ROOT / '.harness/gates/decision-gates.json'
CONFIG = json.loads(REGISTRY.read_text(encoding='utf-8'))
CONDITIONS = CONFIG['gates']['prompt_skill_router']['conditions']
PACK_IDS = {item['id'] for item in CONDITIONS}
VISUAL_IDS = {'concept-article', 'diagram-design'}


@unittest.skipUnless(VISUAL_IDS <= PACK_IDS, 'Optional visual specialist packs are not both registered')
class VisualSpecialistTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.routing = load_script('visual_routing', REPO_ROOT / '.harness/gates/routing.py')
        cls.gate = load_script('visual_gate', REPO_ROOT / '.harness/gates/run_gate.py')

    def matched(self, prompt):
        with patch.dict(os.environ, {}, clear=True):
            scores = self.gate.classify_predicates(prompt, CONDITIONS)
        threshold = CONFIG['gates']['prompt_skill_router']['threshold']
        return {name for name, score in scores.items() if score >= threshold}

    def context_server(self):
        server = SimpleNamespace(tool=lambda: lambda function: function)
        stub = SimpleNamespace(FastMCP=lambda name: server)
        with patch.dict('sys.modules', {'mcp.server.fastmcp': stub}):
            return load_script('visual_context', REPO_ROOT / '.context/mcp_context_server.py')

    def test_representative_deliverables_route_to_their_specialists(self):
        cases = {
            'Write a technical article about browser storage.': 'concept-article',
            'Build a visual essay explaining independent noise.': 'concept-article',
            'Create an HTML article about transactions.': 'concept-article',
            'Draw a system architecture diagram.': 'diagram-design',
            'Show sequence diagrams for the protocol.': 'diagram-design',
            'Diagram-design for a bit-packed wire frame.': 'diagram-design',
        }
        for prompt, expected in cases.items():
            with self.subTest(prompt=prompt):
                self.assertIn(expected, self.matched(prompt))
                self.assertEqual(self.routing.recommend(REPO_ROOT, prompt)['specialist'],
                                 f'.harness/specialists/{expected}.md')

    def test_plain_architecture_icons_and_prose_do_not_load_visual_packs(self):
        cases = ('Design the system architecture.', 'Edit this SVG icon.',
                 'Edit an inline SVG logo.', 'Fix the paragraph in the readme.',
                 'Make slides about transactions.', 'Change the diagrammatic wording.')
        for prompt in cases:
            with self.subTest(prompt=prompt):
                self.assertFalse(self.matched(prompt) & VISUAL_IDS)

    def test_article_owns_a_mixed_browser_and_diagram_request(self):
        prompt = 'Write a technical article with architecture diagrams explaining IndexedDB.'
        self.assertTrue(VISUAL_IDS <= self.matched(prompt))
        expected = '.harness/specialists/concept-article.md'
        self.assertEqual(self.routing.recommend(REPO_ROOT, prompt)['specialist'], expected)
        self.assertEqual(self.context_server().suggest_agent(prompt)['specialist'], expected)

    def test_shared_dependencies_survive_removing_either_registration(self):
        checker = '.harness/tools/verify-diagram-geometry.py'
        for removed in VISUAL_IDS:
            with self.subTest(removed=removed), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                path = root / '.harness/gates/decision-gates.json'
                path.parent.mkdir(parents=True)
                remaining = [item for item in CONDITIONS if item['id'] != removed]
                path.write_text(json.dumps({'gates': {'prompt_skill_router': {'conditions': remaining}}}),
                                encoding='utf-8')
                dependencies = self.routing.registered_files(root)
                self.assertIn(root / checker, dependencies)
                if removed == 'diagram-design':
                    self.assertIn(root / '.harness/specialists/diagram-design.md', dependencies)

    def test_manuals_are_searchable_and_assets_stay_out_of_subsystem_listing(self):
        context = self.context_server()
        cases = {
            'concept article prediction': '.context/references/concept-article/authoring.md',
            'orthogonal archetypes': '.context/references/diagram-design/visual-design.md',
        }
        for query, expected in cases.items():
            with self.subTest(query=query):
                paths = {item['path'].replace('\\', '/') for item in context.find_relevant_context(query)}
                self.assertIn(expected, paths)
                self.assertTrue(all(path.endswith('.md') for path in paths))
        self.assertFalse(VISUAL_IDS & {item['subsystem'] for item in context.list_subsystems()})

    def test_article_starter_passes_shared_geometry_check(self):
        checker = load_script('article_geometry', REPO_ROOT / '.harness/tools/verify-diagram-geometry.py')
        article = REPO_ROOT / '.harness/assets/concept-article/article.html'
        errors, count = checker.validate(article.read_text(encoding='utf-8'))
        self.assertEqual(errors, [])
        self.assertGreater(count, 0)


if __name__ == '__main__':
    unittest.main()
