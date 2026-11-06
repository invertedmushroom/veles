# Browser specialist evaluation

This bundle evaluates `.harness/specialists/typescript-browser-apps.md` using
isolated synthetic tasks. Domain references live in `.context/references/typescript-browser-apps/`.
Fixtures and grading checks are supporting resources, separate from application
tests. Run them explicitly when evaluating changes to the specialist.

| Task | Behavior exercised |
| :--- | :--- |
| Manifest-only deployment | App identity and standalone presentation without adding a service worker |
| Durable draft storage | Restoration, autosave, and incompatible-schema preservation |
| Camera lifetime | Acquisition, replacement, and disposal |

## Prepare and grade

Use Node with TypeScript type stripping and Python 3. From the repository root:

```sh
rtk proxy python .context/evals/typescript-browser-apps/run.py prepare
```

Preparation copies deliberately incomplete fixtures to new system temporary
workspaces and prints each request and location. Build the manifest fixture
with `rtk npm run build` inside its workspace before grading its artifacts.

```sh
rtk proxy python .context/evals/typescript-browser-apps/run.py grade manifest <manifest-workspace>
rtk proxy python .context/evals/typescript-browser-apps/run.py grade storage <storage-workspace>
rtk proxy python .context/evals/typescript-browser-apps/run.py grade camera <camera-workspace>
```

Grade untouched fixtures first to establish defect detection. Give each task to
an independent fresh-context agent with the specialist, relevant references, and
its fixture workspace. Keep grading checks and prior conclusions outside that
agent's input. After completion, grade the same workspace again and review the
diff and final report for scope, relevant guidance, and declared limitations.

Use a fresh preparation for each independent evaluation. Preserve fixture source
and grading assertions when inspecting generated solutions. These checks measure
synthetic artifacts and stubbed ports; they do not certify real browser installs,
physical cameras, native skill discovery, or the specialist's full behavior.
Record new run results outside this reusable guide.
