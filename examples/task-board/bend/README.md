# Comparing a Bend proof with the board test

[Board.bend](Board.bend) represents a board as a list of numeric card IDs and a column on each card. [Proof.bend](Proof.bend) proves by induction that projecting the IDs before and after a move yields identical lists. Consequently, any ID occurring exactly once before the move still occurs exactly once afterward. The proof also applies to absent target IDs and boards that already contain duplicates.

Open the [board preview](../preview/index.html) directly from disk. **Complete** and **Reopen** call the compiled Bend move. The [adapter](board-adapter.js) encodes the clicked card last, calls Bend to set its column, and decodes the result. This appends the card to its destination while preserving the other cards' visible order. The proof covers the IDs in the Bend list. The [offline browser test](../../../tests/browser/bend-board.spec.ts) checks the adapter and both buttons through the rendered columns.

The experiment compiles the Bend move function to an ES module in Chromium. The original [card-ID test](../checks/card-ids.js) runs unchanged against that module through the same adapter.

| Implementation | ID proof | Existing JavaScript test |
| --- | --- | --- |
| Correct move | Pass | Pass |
| Duplicate the moved card | Fail | Fail |
| Duplicate only ID 99 | Fail | Pass. The original fixture exercises three other IDs. |
| Leave the selected card in its old column | Pass | Fail. The test also checks the destination. |

For each variant, the experiment separately moves ID 99 in the compiled module and counts its occurrences. The browser uses the Bend workshop checker, which does not perform the independent Lean-kernel recheck available through native `bend --verdict`.

## Reproduce

Build the pinned workshop core once. Run these commands from an empty directory outside Veles using a POSIX shell or Git Bash with Git, Node and npm on the path.

```sh
git init -q bend
git -C bend fetch --depth 1 https://github.com/bendlang/bend.git 624dd9f4607cd29b0871a9b96d413bfb11e92f52
git -C bend checkout --detach FETCH_HEAD
git init -q workshop
git -C workshop fetch --depth 1 https://github.com/np/bend-workshop.git c2e0634fb3cb909c1c14cf506092ca348d48d4bb
git -C workshop checkout --detach FETCH_HEAD
(cd workshop && npm ci --ignore-scripts && sh build.sh --minify)
```

From the Veles checkout with its dependencies and Playwright Chromium installed, run the four comparisons. Supply the absolute path to the core you built.

```sh
npm run eval:bend-board -- "/path/to/workshop/dist/bend-core.js"
```

This command also rebuilds the standalone script in memory and compares it with the copy in the preview. After editing the Bend source or adapter, append `--write-preview` to regenerate [board.js](../preview/board.js). The board itself opens without the compiler or a server.

The comparisons run offline. Append `--live` to also run the workbench's configured OpenAI model on the duplication bug. The model receives the checker diagnostic and can edit one expression in the matching-card branch. Each proposal goes through the checker and the original JavaScript test. The harness independently rechecks the committed repair while holding the proof and test fixed. The JavaScript repair evaluation (`npm run eval:board`) allows edits across the implementation, so edit counts are descriptive of each task.
