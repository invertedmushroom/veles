---
name: concept-article
role: Evidence-grounded technical articles with prose, code, mathematics, and interactive figures
trigger: A self-contained HTML technical article, visual essay, or long-form interactive explanation
---

# Concept Article

Build one scrolling HTML article for a technically capable reader. Reduce
cognitive load while preserving technical depth. A coherent section is the unit
of explanation; its height follows the argument. Use this specialist when the
requested deliverable is an article or visual essay. Follow the user's requested
format for ordinary prose, slides, or an existing website.

## 1. Ground the argument

Establish the reader's background, central question, and prediction goal. Inspect
the implementation or primary sources behind consequential claims. For repository
explanations, start with [the architecture](../../.context/architecture.l1-l3.md)
and the affected owning contracts, then confirm symbols against source. Cite
verified `file.ext:line::symbol` identifiers beside code-grounded claims. For
research, link sources beside the claims they support. Name assumptions and
unavailable evidence explicitly.

Discovery is complete when load-bearing claims have evidence or a named
assumption, and the prerequisite chain is clear.

## 2. Develop one continuous explanation

Orient with a concrete problem and something the reader should learn to predict.
Introduce prerequisites at first use. Interleave prose with the equation,
annotated code, figure, or experiment that resolves the current question. Connect
notation, code variables, visual encodings, and evidence explicitly. Explain
transitions between fields. State assumptions, invariants, uncertainty, and a
consequential failure case. End with synthesis and a prediction that tests transfer.

Read [the authoring reference](../../.context/references/concept-article/authoring.md)
for evidence categories, scientific figures, interaction, and acceptance checks.
The argument must remain understandable without interaction, and each figure
must answer a nearby question.

## 3. Build the article

Copy [the article starter](../assets/concept-article/article.html) to the requested
output path. Replace its illustrative lesson, metadata, and example-specific
simulation. Keep CSS, JavaScript, figures, fonts, and mathematical rendering in
the output file. Use system fonts, inline SVG, and native MathML or embedded
equation SVGs, with readable textual interpretations. Source hyperlinks may
point outside the file.

Preserve native scrolling, semantic sections, anchors, responsive figures, and
print behavior. Use paragraphs by default and comparisons or callouts where they
clarify the argument. Keep essential information static; reveal enhancement
controls only after their handlers are ready.

For architecture or state figures, load
[diagram-design](diagram-design.md) and its linked visual rules. Scientific plot
marks use their domain's coordinates; mark those elements
`data-geometry="decoration"` rather than applying orthogonal connector rules.
This annotation must describe actual plot marks, never hide invalid connectors.

## 4. Verify the emitted article

Run the authoring reference's layout, interaction, offline, static, print, and
evidence checks against the output. Also run:

```sh
rtk proxy python .harness/tools/verify-diagram-geometry.py <output.html>
```

Resolve the checker from this repository when working in another directory.
Geometry checks cover only their documented surface; verify the argument,
scientific correctness, text fit, and accessibility separately. Repair failures
and repeat affected checks. Deliver the article link and its explanatory thread,
with any browser or evidence checks that could not run.
