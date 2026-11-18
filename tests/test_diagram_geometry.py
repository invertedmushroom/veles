"""Regression cases for the shared HTML/SVG geometry checker."""

import importlib.util
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

CHECKER = Path(__file__).resolve().parents[1] / '.harness/tools/verify-diagram-geometry.py'
spec = importlib.util.spec_from_file_location('geometry', CHECKER)
geometry = importlib.util.module_from_spec(spec)
if CHECKER.is_file():
    spec.loader.exec_module(geometry)


@unittest.skipUnless(CHECKER.is_file(), 'Optional visual geometry checker is not installed')
class GeometryTests(unittest.TestCase):
    def errors(self, body):
        return geometry.validate(body)[0]

    def svg(self, body, namespace=True):
        ns = ' xmlns="http://www.w3.org/2000/svg"' if namespace else ''
        return f'<svg{ns}>{body}</svg>'

    def test_every_svg_is_checked(self):
        good = self.svg('<rect width="40" height="40"/>')
        bad = self.svg('<rect x="1" width="40" height="40"/>')
        self.assertTrue(any('SVG 2: Grid' in error for error in self.errors(good + bad)))

    def test_namespace_is_optional(self):
        self.assertTrue(self.errors(self.svg('<rect x="1" width="40" height="40"/>', False)))
        self.assertFalse(self.errors(self.svg('<rect width="40" height="40"/>', False)))

    def test_node_fill_does_not_hide_collisions(self):
        for fill in ('var(--paper)', 'var(--soft)', '#f5f5f5', 'none'):
            with self.subTest(fill=fill):
                body = f'<rect width="40" height="40" fill="{fill}"/><rect x="4" width="40" height="40"/>'
                self.assertTrue(any('Collision' in error for error in self.errors(self.svg(body))))

    def test_background_and_mask_roles_are_explicit(self):
        body = '<g data-layer="zones"><rect width="80" height="80"/></g><rect width="40" height="40"/><rect width="16" height="16" data-geometry="mask"/>'
        self.assertFalse(self.errors(self.svg(body)))
        self.assertTrue(self.errors(self.svg(body.replace('width="80"', 'width="81"'))))

    def test_touching_nodes_and_separate_svgs_do_not_collide(self):
        body = self.svg('<rect width="40" height="40"/><rect x="40" width="40" height="40"/>')
        self.assertFalse(self.errors(body + body))

    def test_rounded_paths_track_arc_endpoints(self):
        for path in ('M 0 0 L 40 0 A 8 8 0 0 1 48 8 L 48 40',
                     'm 0 0 h 40 a 8 8 0 0 1 8 8 v 32',
                     'M 0 0 H 40 A 6 6 0 0 1 52 0 H 80'):
            with self.subTest(path=path):
                self.assertFalse(self.errors(self.svg(f'<path d="{path}"/>')))
        self.assertTrue(self.errors(self.svg('<path d="M 0 0 H 40 A 8 8 0 0 1 48 8 L 60 40"/>')))

    def test_implicit_lines_and_closepath_are_checked(self):
        for path in ('M 0 0 8 8', 'm 0 0 8 8', 'M 0 0 H 8 V 8 Z'):
            with self.subTest(path=path):
                self.assertTrue(self.errors(self.svg(f'<path d="{path}"/>')))
        self.assertFalse(self.errors(self.svg('<path d="M 0 0 4e1 0 V 40 H 0 Z"/>')))

    def test_marker_triangles_are_not_connectors(self):
        self.assertFalse(self.errors(self.svg('<defs><marker><path d="M 0 0 L 8 3 L 0 6 Z"/></marker></defs><path d="M 0 0 H 40"/>')))

    def test_unsupported_geometry_fails_explicitly(self):
        cases = ['<path d="M 0 0 C 1 2 3 4 5 6"/>', '<path d="M 0 0 L"/>',
                 '<g transform="translate(2 0)"><rect width="40" height="40"/></g>',
                 '<rect width="100%" height="40"/>', '<rect width="NaN" height="40"/>',
                 '<line x2="8" y2="8"/>', '<use href="#node"/>']
        for body in cases:
            with self.subTest(body=body):
                self.assertTrue(self.errors(self.svg(body)))

    def test_missing_and_malformed_svg_fail(self):
        self.assertTrue(self.errors('<html></html>'))
        self.assertTrue(self.errors('<svg><g></svg>'))
        self.assertFalse(self.errors('<script>const example = "<svg>";</script>' + self.svg('<path d="M0 0 H40"/>')))

    def test_invalid_commands_and_arcs_fail(self):
        cases = ('', 'L 0 0', 'Z', '0 0', 'M 0 0 @', 'M 0 0 H',
                 'M 0 0 Z 4 4', 'M 0 0 A 8 8 0 0 1 16 8',
                 'M 0 0 A 8 8 90 0 1 8 8', 'M 0 0 A 8 8 0 1 1 8 8',
                 'M 0 0 A 8 8 0 0 2 8 8')
        for path in cases:
            with self.subTest(path=path):
                self.assertTrue(self.errors(self.svg(f'<path d="{path}"/>')))

    def test_relative_subpaths_and_vertical_bridges_pass(self):
        cases = ('M 0 0 h 40 v 40 h -40 z m 8 8 h 16',
                 'M 0 0 V 40 A 6 6 0 0 0 0 52 V 80',
                 'M 0 0 L 40 0 A 8 8 0 0 0 48 -8 V -40')
        for path in cases:
            with self.subTest(path=path):
                self.assertFalse(self.errors(self.svg(f'<path d="{path}"/>')))

    def test_roles_do_not_bypass_grid_or_geometry_support(self):
        cases = ('<g data-geometry="unknown"><rect width="40" height="40"/></g>',
                 '<rect width="41" height="40" data-geometry="decoration"/>',
                 '<svg><rect width="40" height="40"/></svg>',
                 '<g style="transform:translate(4px)"><rect width="40" height="40"/></g>',
                 '<rect width="0" height="40"/>', '<rect width="40" height="-4"/>')
        for body in cases:
            with self.subTest(body=body):
                self.assertTrue(self.errors(self.svg(body)))

    def test_decoration_exempts_artwork_from_connector_and_collision_rules(self):
        body = ('<rect width="40" height="40"/>'
                '<g data-geometry="decoration"><rect x="4" width="40" height="40"/>'
                '<path d="M0 0 C1 2 3 4 5 6"/><polygon points="0,0 1,1 2,0"/></g>')
        self.assertFalse(self.errors(self.svg(body)))

    def test_cli_checks_input_without_modifying_it(self):
        for body, expected in (('<rect width="40" height="40"/>', 0),
                               ('<rect width="41" height="40"/>', 1)):
            with self.subTest(body=body), tempfile.TemporaryDirectory(prefix='diagram geometry ') as directory:
                path = Path(directory) / 'a diagram.html'
                content = self.svg(body)
                path.write_text(content, encoding='utf-8')
                result = subprocess.run([sys.executable, str(CHECKER), str(path)],
                                        capture_output=True, text=True, timeout=10)
                self.assertEqual(result.returncode, expected, result.stderr)
                self.assertIn('Checked' if expected == 0 else 'Geometry violations', result.stdout)
                self.assertEqual(path.read_text(encoding='utf-8'), content)

    def test_main_returns_diagnostics_and_svg_count(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'diagram.html'
            path.write_text(self.svg('<rect width="40" height="40"/>') * 2, encoding='utf-8')
            output = StringIO()
            with redirect_stdout(output):
                self.assertEqual(geometry.main(str(path)), 0)
            self.assertIn('Checked 2 SVG(s)', output.getvalue())


if __name__ == '__main__':
    unittest.main()
