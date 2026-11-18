# Concept article authoring

Reusable guidance for the
[concept-article specialist](../../../.harness/specialists/concept-article.md).
These are presentation rules, not an adopting project's architecture contract.

## Figures, mathematics, and evidence

- Choose the form for the claim: a plot, distribution, matrix, construction,
  timeline, state trace, or architecture diagram. Label axes, units, scales,
  legends, normalization, uncertainty, and data sources as applicable. Identify
  schematics explicitly.
- Reuse symbols across prose, equations, code, and figures. Define notation
  before use. Distinguish the mathematical model, its numerical approximation,
  and its physical or runtime implementation.
- Label measured results, reproduced results, synthetic simulations, theoretical
  predictions, and illustrative values. Include relevant setup, baseline, sample
  size, and limitations. One successful trace cannot establish a general claim.
  An experiment that cannot run remains a proposed experiment.
- For architecture and state diagrams, use the
  [diagram visual reference](../diagram-design/visual-design.md). Scientific curves
  and data marks use their own coordinate system and
  `data-geometry="decoration"`; this does not exempt rectangles from grid checks.
- Give every SVG a `viewBox`, `<title>`, and `<desc>`. Keep labels legible at
  narrow widths by simplifying, reflowing, or separating figures. Pair color
  with labels or line styles.

## Meaningful interaction

The [starter](../../../.harness/assets/concept-article/article.html) demonstrates
three enhancements. Replace the example's mathematics and simulation when
changing its subject.

- A parameter experiment changes one input and updates the nearby figure and
  textual result together. State what is fixed, what changes, and what the
  result can establish.
- Symbol linking uses matching `data-sym` values in prose, code, and SVG.
  Keyboard focus and pointer hover highlight matching representations.
- A prediction reveal uses `.reveal-button`, `aria-controls`, and a
  `[data-answer]` element. Its answer remains readable without JavaScript and
  in print.

Keep the argument and informative default figures in static HTML. Hide controls
until handlers are ready. Keep essential caveats visible. Interactions must work
by keyboard without requiring hover, animation, or autoplay. When adding a
control, verify that control's mechanism rather than relying on the sample's
experiment. Animation needs reduced-motion support and a static alternative.
Keep browser scrolling and keyboard shortcuts native.

## Acceptance checks

Use available browser tools or the project's browser runner. Check the emitted
article itself; a template or DOM snapshot is insufficient evidence of layout.

| Surface | Check |
| :--- | :--- |
| Scrolling and layout | At desktop, 390px, and 320px widths, no document horizontal overflow. Sections remain in document flow and may extend beyond one viewport. Long code or tables may scroll in labeled, keyboard-focusable containers. Check 200% zoom or equivalent text enlargement. |
| Figures and equations | Labels remain readable without overlap or clipping. Plot marks agree with stated data, scales, and relationships. Equations have textual interpretations. |
| Controls | Exercise every control, input extrema, and meaningful combinations. Assert resulting numbers and visual states against the mechanism. Check keyboard operation, accessible names, and visible focus. |
| Offline and static | With networking blocked, no failed asset requests. With JavaScript disabled, the full explanation, useful default figures, caveats, and answers remain readable. |
| Motion and print | Reduced motion preserves essential information. Print hides controls but retains prose, figures, answers, and displayed experiment results. |
| Evidence | Check source links and each claim's scope. Disclose unexecuted experiments and unchecked branches. |

Run the [geometry checker](../../../.harness/tools/verify-diagram-geometry.py) for
inline SVG. It checks rectangle grid alignment, foreground rectangle collisions,
and supported connector geometry. Plot marks annotated as decoration are outside
connector checks. A pass does not establish scientific correctness, axis
semantics, text fit, accessibility, or the article's argument.
