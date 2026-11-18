---
name: diagram-design
role: Software topology, protocol, state, data-layout, and lifecycle diagrams in HTML and inline SVG
trigger: Creating or revising software engineering diagrams as self-contained HTML or inline SVG
---

# Diagram Design

Generate self-contained HTML and inline SVG diagrams from specifications, source
code, or system flow descriptions. Inspect the relevant
[architecture](../../.context/architecture.l1-l3.md), owning contracts, and source
before drawing a repository's behavior. Distinguish target design from verified
behavior. Respect an explicitly requested format or established visual system;
the linked palette and archetypes are the default for new HTML/SVG diagrams.

For a full explanatory article, use [concept-article](concept-article.md) to own
the argument and this specialist for its software diagrams. Do not apply
orthogonal connector rules to scientific curves, image assets, or ordinary icons.

## 1. Inventory topology

Extract components, actors, states, structures, and edges from evidence. Assign
each entity and relationship to a diagram. Count a contiguous memory strip,
wire frame, or ring buffer as one composite node. Split topologies above nine
nodes into an overview and detail diagrams; keep each diagram at nine or fewer.

Choose the [archetype](../../.context/references/diagram-design/visual-design.md#archetypes)
and declare its primary axis (`LR` or `TB`). Use separate zones or diagrams when
the system combines different archetypes.

## 2. Calculate layout before SVG

Read the relevant [visual rules](../../.context/references/diagram-design/visual-design.md)
for typography, box math, routing, layers, and color semantics. Calculate exact
`x`, `y`, `width`, and `height` for nodes, zones, and masks on a 4px grid. Keep
foreground node boxes disjoint. Route horizontal and vertical connectors with
8px quarter-circle elbows or 6px semicircular bridges. Allocate fan ports and
at least 12px parallel clearance before emitting paths.

Use local fonts or system fallbacks so output remains readable offline. Give
every SVG a `viewBox`, `<title>`, and `<desc>`. Reflow or split dense figures at
narrow widths rather than making labels illegible. Pair color with labels or
line styles. Keep all output assets inline, with no external JavaScript.

## 3. Annotate geometry and layers

Unmarked rectangles are foreground nodes regardless of fill or dash pattern.
Mark background containers `data-geometry="zone"`, edge masks
`data-geometry="mask"`, and intentionally overlapping node artwork
`data-geometry="decoration"`. Groups may assign `data-layer="zones"`,
`"edge-masks"`, or `"nodes"` to descendants. All rectangles still receive grid
checks; marker definitions inside `<defs>` are excluded.

Use explicit canvas coordinates. Flatten transformed, reused, or nested SVG
geometry before checking it. Decorative paths outside `<defs>` need
`data-geometry="decoration"`. Apply that role only to actual artwork or plot
marks. It must not conceal invalid architecture connectors.

## 4. Verify and deliver

```sh
rtk proxy python .harness/tools/verify-diagram-geometry.py <output.html>
```

Resolve the checker from this repository if the working directory differs.
It checks every inline SVG for rectangle grid alignment, foreground rectangle
collisions, and supported connector geometry. It does not establish topology
correctness, node budget, text fit, connector clearance, or painter's order.

Confirm those properties against evidence and in a browser. Inspect desktop and
narrow widths, keyboard access for any controls, offline behavior, and print
legibility. Repair failures and repeat affected checks. Deliver the output link
and report checks that could not run.
