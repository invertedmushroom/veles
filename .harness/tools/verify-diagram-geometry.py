#!/usr/bin/env python3
"""Lint explicit SVG rectangles and orthogonal connectors in HTML.

Adapted from the diagram-design skill. Colors do not determine collision roles.
This checks static geometry, not browser layout, accessibility, or semantics.
"""

from html.parser import HTMLParser
from math import isclose, isfinite
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

Point = tuple[float, float]
Box = tuple[float, float, float, float]
TOKEN = re.compile(r'[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?')
ARITY = {'M': 2, 'L': 2, 'H': 1, 'V': 1, 'A': 7}
LAYER_ROLE = {'zones': 'zone', 'edge-masks': 'mask', 'nodes': 'node'}
ROLES = frozenset(('node', 'zone', 'mask', 'decoration'))


class SVGParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.roots = []
        self.stack = []
        self.errors = []

    def handle_starttag(self, tag, attrs):
        if tag != 'svg' and not self.stack:
            return
        element = ET.Element(tag.split(':')[-1], dict(attrs))
        if self.stack:
            self.stack[-1].append(element)
        else:
            self.roots.append(element)
        self.stack.append(element)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if not self.stack:
            return
        if self.stack[-1].tag != tag.split(':')[-1]:
            self.errors.append(f'Malformed SVG: unexpected closing tag </{tag}>.')
            return
        self.stack.pop()


def number(value: str) -> float:
    result = float(value)
    if not isfinite(result):
        raise ValueError('coordinates must be finite')
    return result


def check_grid(value: float, name: str) -> str | None:
    if not isclose(value / 4, round(value / 4), abs_tol=1e-9):
        return f'Grid error: {name} value {value:g} is not a multiple of 4px.'
    return None


def _path_tokens(data: str) -> list[str]:
    if re.sub(TOKEN, '', data).strip(' ,\t\n\r'):
        raise ValueError('malformed path data')
    tokens = TOKEN.findall(data)
    if not tokens:
        raise ValueError('empty connector path')
    return tokens


def _command_values(tokens: list[str], index: int, command: str) -> list[float]:
    if command.upper() not in ARITY:
        raise ValueError(f'unsupported connector command {command!r}; use M/L/H/V/A/Z')
    count = ARITY[command.upper()]
    args = tokens[index:index + count]
    if len(args) != count or any(item.isalpha() for item in args):
        raise ValueError(f'incomplete {command} command')
    return [number(item) for item in args]


def _path_commands(data: str):
    tokens = _path_tokens(data)
    command = None
    index = 0
    while index < len(tokens):
        if tokens[index].isalpha():
            command = tokens[index]
            index += 1
            if command.upper() == 'Z':
                yield command, []
                command = None
                continue
        if command is None:
            raise ValueError('connector values require a command')
        values = _command_values(tokens, index, command)
        index += len(values)
        yield command, values
        if command.upper() == 'M':
            command = 'l' if command.islower() else 'L'


def _target(command: str, values: list[float], cursor: Point) -> Point:
    origin = cursor if command.islower() else (0.0, 0.0)
    if command.upper() == 'H':
        return values[0] + origin[0], cursor[1]
    if command.upper() == 'V':
        return cursor[0], values[0] + origin[1]
    return values[-2] + origin[0], values[-1] + origin[1]


def _straight(cursor: Point, target: Point) -> None:
    if not (isclose(target[0], cursor[0], abs_tol=1e-9) or
            isclose(target[1], cursor[1], abs_tol=1e-9)):
        raise ValueError(f'diagonal segment from {cursor} to {target}')


def _bridge(dx: float, dy: float) -> bool:
    return ((isclose(dx, 12) and isclose(dy, 0, abs_tol=1e-9)) or
            (isclose(dy, 12) and isclose(dx, 0, abs_tol=1e-9)))


def _check_arc(values: list[float], cursor: Point, target: Point) -> None:
    rx, ry, rotation, large, sweep = values[:5]
    dx, dy = abs(target[0] - cursor[0]), abs(target[1] - cursor[1])
    quarter = all(isclose(v, 8, abs_tol=1e-9) for v in (rx, ry, dx, dy))
    bridge = isclose(rx, 6) and isclose(ry, 6) and _bridge(dx, dy)
    if rotation != 0 or large != 0 or sweep not in (0, 1) or not (quarter or bridge):
        raise ValueError('use r=8 quarter-circle elbows or r=6 semicircular bridge hops')


def check_path(data: str) -> None:
    """Track endpoints, including relative, implicit, arc, and close commands."""
    cursor = (0.0, 0.0)
    start = None
    for command, values in _path_commands(data):
        op = command.upper()
        if start is None and op != 'M':
            raise ValueError('connector must begin with M or m')
        if op == 'Z':
            _straight(cursor, start)
            cursor = start
            continue
        target = _target(command, values, cursor)
        if op == 'M':
            start = target
        elif op == 'A':
            _check_arc(values, cursor, target)
        else:
            _straight(cursor, target)
        cursor = target


def _rectangle(element: ET.Element) -> Box:
    box = tuple(number(element.get(key, '0')) for key in ('x', 'y', 'width', 'height'))
    if box[2] <= 0 or box[3] <= 0:
        raise ValueError('rectangle width and height must be positive')
    return box


def _rectangle_errors(box: Box) -> list[str]:
    errors = []
    for key, value in zip(('x', 'y', 'width', 'height'), box):
        error = check_grid(value, f'rect {key}')
        if error:
            errors.append(error)
    return errors


def _line(element: ET.Element) -> None:
    x1, y1, x2, y2 = (number(element.get(key, '0')) for key in ('x1', 'y1', 'x2', 'y2'))
    _straight((x1, y1), (x2, y2))


def _connector(element: ET.Element) -> None:
    if element.tag == 'path':
        check_path(element.get('d', ''))
    elif element.tag == 'line':
        _line(element)
    elif element.tag in ('polyline', 'polygon'):
        raise ValueError('use path elements for connectors or mark node artwork as decoration')


def _unsupported_geometry(element: ET.Element, root: ET.Element) -> bool:
    return bool(element.get('transform') or
                re.search(r'\btransform\s*:', element.get('style', '')) or
                element.tag == 'use' or (element.tag == 'svg' and element is not root))


def _element_geometry(element: ET.Element, role: str) -> tuple[list[str], list[Box]]:
    try:
        if element.tag == 'rect':
            box = _rectangle(element)
            return _rectangle_errors(box), [box] if role == 'node' else []
        if role != 'decoration':
            _connector(element)
    except (TypeError, ValueError) as error:
        return [f'{element.tag}: {error}'], []
    return [], []


def _collisions(boxes: list[Box]) -> list[str]:
    errors = []
    for index, first in enumerate(boxes):
        x1, y1, w1, h1 = first
        for second in boxes[index + 1:]:
            x2, y2, w2, h2 = second
            if not (x1 + w1 <= x2 or x2 + w2 <= x1 or
                    y1 + h1 <= y2 or y2 + h2 <= y1):
                errors.append(f'Collision error: foreground rectangles {first} and {second} overlap.')
    return errors


def check_svg(root: ET.Element) -> list[str]:
    errors = []
    boxes = []

    def visit(element, inherited_role='node'):
        if element.tag == 'defs':
            return
        role = element.get('data-geometry', LAYER_ROLE.get(element.get('data-layer'), inherited_role))
        if role not in ROLES:
            errors.append(f'Unknown data-geometry role: {role!r}.')
            return
        if _unsupported_geometry(element, root):
            errors.append('Unsupported transformed, reused, or nested geometry; use explicit canvas coordinates.')
            return
        found_errors, found_boxes = _element_geometry(element, role)
        errors.extend(found_errors)
        boxes.extend(found_boxes)
        for child in element:
            visit(child, role)

    visit(root)
    return errors + _collisions(boxes)


def validate(content: str) -> tuple[list[str], int]:
    parser = SVGParser()
    parser.feed(content)
    parser.close()
    errors = list(parser.errors)
    if parser.stack:
        errors.append('Malformed SVG: unclosed elements.')
    if not parser.roots:
        errors.append('No inline SVG found.')
    for index, root in enumerate(parser.roots, 1):
        errors.extend(f'SVG {index}: {error}' for error in check_svg(root))
    return errors, len(parser.roots)


def main(path: str) -> int:
    errors, count = validate(Path(path).read_text(encoding='utf-8'))
    if errors:
        print('FAIL: Geometry violations:\n' + '\n'.join(f'  - {error}' for error in errors))
        return 1
    print(f'PASS: Checked {count} SVG(s): rectangle grid, foreground rectangle collisions, connector geometry.')
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 2:
        print('Usage: python verify-diagram-geometry.py <diagram.html>')
        sys.exit(1)
    sys.exit(main(sys.argv[1]))
