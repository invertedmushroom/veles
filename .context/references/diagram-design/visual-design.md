# Diagram visual design

Reusable defaults for the
[diagram-design specialist](../../../.harness/specialists/diagram-design.md).
An established project theme or explicitly requested format takes precedence.

## Palette and tokens

Declare CSS custom properties on `:root` and use `var(--token)` for SVG colors:

| Token | Default | Meaning |
| :--- | :--- | :--- |
| `--paper` | `#f5f5f5` | Canvas and edge-label masks |
| `--ink` | `#2d3142` | Node borders, primary text, synchronous connectors |
| `--muted` | `#6b7080` | Sublabels, lifelines, asynchronous connectors |
| `--soft` | `#e4e4e2` | Zones, overlap bands, table headers |
| `--accent` | `#bf4520` | Bottleneck, entry point, exclusive write, critical path |

Use flat fills and crisp 1.5px strokes. Limit accent to two focal nodes or one
critical path per diagram. Keep remaining elements in ink, muted, or soft.
Article figures may inherit the article palette while retaining these semantics.

## Typography and box math

Keep fonts offline: use Georgia/serif for editorial titles, system-ui/sans-serif
for node titles, and ui-monospace/monospace for technical metadata. Embedded
Instrument Serif, Geist, and Geist Mono may replace these fallbacks when available;
do not add a Google Fonts runtime dependency.

| Tier | Size and weight | Estimated character advance |
| :--- | :--- | :--- |
| Diagram title / editorial callout | 24–26px regular / 14px italic | Measure actual text |
| Node title / state | 13–14px, 600 | `0.60 * font_size` (8.4px at 14px) |
| Metadata, ports, types, badges, byte widths | 11px, 500 | `0.62 * font_size` (6.82px at 11px) |

For each text tier in a node, estimate the longest line's width. Take the largest
result, add at least 32px horizontal padding (16px per side), and round up:
`box_width = ceil((text_width + 32) / 4) * 4`. Estimates require browser text-fit
inspection with the actual font, especially for non-Latin text.

Single-line boxes are 40px high; title plus sublabel 56px; three lines 72px;
four lines 96px. Schema tables use a 36px header and 24–28px rows. Keep every
rectangle's coordinates and dimensions on the 4px grid.

Merge two nodes into a multi-line node only when they always travel together
with a single 1:1 arrow and the merge preserves the explanation. Spatial
containment already expresses membership; omit redundant zone-to-child edges.

## Orthogonal routing

1. If ports share `x` or `y`, emit a straight `M x1 y1 L x2 y2` path.
2. Otherwise join orthogonal segments with 8px quarter-circle elbows
   (`A 8 8 0 0 1` or `A 8 8 0 0 0`, with endpoints matching the turn).
3. For `N` connectors on an edge of length `L`, allocate port `k` at
   `round((L * k / (N + 1)) / 4) * 4`, for `k=1..N`. Maintain at least 12px
   between adjacent ports; expand the node dimension when needed.
4. Keep parallel segments at least 12px apart.
5. At unavoidable crossings, insert a 6px semicircular bridge
   (`A 6 6 0 0 1`) on the horizontal path.
6. Put edge labels on the longest straight segment: uppercase, mono 10–11px,
   up to 14 characters. Use an opaque paper mask, width at least text width plus
   12px rounded to the grid, height 16px. Leave at least 8px of visible stroke
   between mask and node border.

## Layer order

Emit elements in this painter's order:

1. `<defs>` with 8x6 arrowhead markers in ink, muted, or accent.
2. Zones and overlap bands: soft fills, `rx="8"`, dashed `4 4` or `2 3` borders.
3. Connectors: `fill="none"`, 1.5px strokes. Solid ink denotes synchronous calls,
   reliable streams, or ownership transfer. Dashed muted (`5 4`) denotes async
   events, broadcasts, snapshots, or read-only borrows. Dotted muted (`2 3`)
   denotes compilation or type-definition boundaries. Accent may emphasize the
   critical path, exclusive write, or high-frequency datagrams within the focal
   budget. Label transport separately; color alone does not establish reliability.
4. Opaque edge-label masks.
5. Edge-label text centered over masks.
6. Foreground nodes, contiguous cells, lifecycle spans, and their labels. Default
   boxes use paper fill and `rx="6"`.

## Archetypes

| Topology | Layout and distinguishing marks |
| :--- | :--- |
| Multi-tier runtime | TB tiers, LR dataflow. Partition into runtime/frequency bands. Label cross-tier transport and rates from evidence; use matching badges for shared compiled modules or schemas. |
| Spatial partition / sharding | LR neighboring partitions with a border and a soft overlap/ghost band. Mark hysteresis or overflow thresholds with dashed accent lines. Route sync across the band. |
| Wire frame / contiguous buffer | LR adjacent cells: `x_next = x + width`, shared y and 44px or 52px height. Label widths or indices; accent active fields or write heads. The strip counts as one composite node. |
| Lifecycle spans | TB phases, LR lanes. Align phases on the grid. Place 8px-wide span bars in a gutter beside exactly the phases they cover; accent exclusive write/rollback windows, ink shared reads. |
| Relational / schema model | LR tables with 36px header bands and mono rows. Label PK/FK/index semantics explicitly; accent PK, muted FK. |
| Sequence protocol | LR actor headers, TB time. Use 40px headers, at least 160px center spacing, dashed lifelines, and 12px-wide execution spans. |
| State machine | LR pill states, `rx="20"`, height 40px. Initial 10px filled circle and entry arrow; terminal double border inset by 4px. Mark inner terminal artwork as decoration. Use `[GUARD_NAME]` edge labels. |
| DAG / pipeline | LR stages with 80px gutters. Branch from dedicated fan ports rather than diamonds; label branch conditions. |

## Checker boundary

[verify-diagram-geometry.py](../../../.harness/tools/verify-diagram-geometry.py)
accepts explicit canvas coordinates, positive finite rectangles, and orthogonal
`M/L/H/V/A/Z` connector paths, including relative and implicit commands. It
rejects unsupported transformed/reused/nested geometry. Annotations distinguish
zones, masks, nodes, and decoration; all rectangles receive grid checks.
Validate topology, text fit, line clearance, actual font metrics, accessibility,
and layer order separately. Checker success is not browser or semantic evidence.
