# Verified documentation authoring

Reusable manual for the
[verified-docs specialist](../../../.harness/specialists/verified-docs.md).
Documentation is a set of claims; each claim class has a verification move and
a single owning sink.

## Claim-verification checklist

| Claim class | Verification move before the turn ends |
|---|---|
| Shell command / script | Execute it, or confirm the script exists in the owning manifest (`package.json` scripts, `pyproject.toml`, task runner config) |
| CLI flag | Confirm against the installed tool's own help output or source, never recall |
| File or directory path | Confirm the path exists in the live tree at cite time |
| Environment variable | Confirm it appears in the committed env example file or the config module that reads it |
| Behavioral guarantee | Name the test in `tests/` that asserts it; otherwise mark unverified or omit |
| Count ("N tests pass") | Produce the count by running the suite in this session, or cite the command instead of the number |
| Version number | Read it from the lockfile or manifest, never from memory |

Prefer drift-proof formulations: name the script over inlining its file list,
cite the command over hardcoding its output, link the owning contract over
summarizing it.

## Sink rules

- `README.md` is the operational entrypoint for humans: one-sentence
  boundary, bootstrap, operational model, verification. Order sections by user
  action, never by directory tree.
- Requested human guides live as Markdown under `docs/`, organized by audience
  folder (for example `guide/`, `operations/`, `security/`): one authoritative
  page per topic, claims verified like any README claim, edited in place.
- Interactive or visual deep-dives are standalone zero-dependency
  `docs/<topic>.html` files.
  Where the `concept-article` and `diagram-design` packs are registered, author
  through them and run the shared geometry checker; otherwise keep the file
  self-contained with inline CSS/SVG and no build step.
- The harness context server indexes only `.context/` and registered reference
  manuals — not `docs/` — but client-side search still surfaces `docs/` prose,
  so unverified or duplicated statements there mislead agents and humans alike.
  Machine facts route through the Fact Placement Table in `CONSTITUTION.md`;
  never add narrative to `.context/`.
- Examples never embed live tokens, machine-specific absolute paths, or
  session identifiers; use repository-relative paths and placeholder values.
- Release notes summarize user-visible behavior changes with the verifying
  test or command per entry; implementation chronology stays in `git log`.

## Update discipline

- Edit claims in place; never append "update" sections that contradict earlier
  text (context clash for both humans and agents).
- When code changes invalidate a README claim, the same change updates the
  claim — stale instructions are review findings, not backlog items.
- When a requested claim cannot be verified in-session (live account access,
  external hardware), state that explicitly next to the claim.
