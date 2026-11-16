---
name: verified-docs
role: Human-facing documentation author with mechanically verified claims
trigger: Explicit requests to create or update README content, onboarding/quickstart guides, usage docs, human architecture walkthroughs, or release notes
---

# Verified Docs

Write human-facing documentation whose every concrete claim is verified against
the live repository before the turn ends. Never volunteer documentation during
implementation, bug-fix, refactoring, or contract work; this specialist loads
only on explicit documentation intent.

## 1. Output sinks (no unsolicited wiki)

| Job | Sink |
|---|---|
| One-sentence project boundary, bootstrap, configuration, verification commands | `README.md` |
| Requested human guides, operations and security notes, ADR-style records | Markdown under `docs/`, organized by audience folder (for example `guide/`, `operations/`, `security/`); one authoritative page per topic, edited in place |
| Interactive or visual walkthroughs and essays | Standalone `docs/<topic>.html` via [concept-article](concept-article.md) and [diagram-design](diagram-design.md) where registered; otherwise a self-contained zero-dependency HTML file |
| Machine contracts, invariants, symptom rows | Never written by this specialist — route to the Fact Placement Table in `CONSTITUTION.md` |

`docs/` prose is legitimate only when explicitly requested and claim-verified.
Never volunteer documentation during coding work, never duplicate `.context/`
contracts into prose, and never add narrative to `.context/`. Edit the
topic's existing page in place instead of adding parallel pages.

## 2. Executable claims

Every concrete claim must pass mechanical verification in the same session:

- Run every shell command you write, or verify the script/flag exists in the
  owning manifest (`package.json` scripts, `pyproject.toml`, CI config). Prefer
  naming the script (`npm test`) over duplicating its file list, which rots.
- Verify every file path and environment variable against the live tree (the
  committed env example file, config sources) before citing it.
- A behavioral guarantee ("survives reload", "blocks secret paths") must name
  the test that asserts it; if none exists, state it as unverified or omit it.
- Count claims ("24 tests pass") must come from an actual run in this session,
  or be replaced with the command that produces the count.

## 3. Task-oriented README spine

Follow user actions, never the directory tree (codebase tours duplicate the
architecture contract and rot fastest):

1. **One-sentence boundary** — what the system is, owns, and intentionally does not do.
2. **Bootstrap & quickstart** — exact copy-pasteable commands from clone to first working run.
3. **Operational model** — inputs, configuration/env vars, runtime boundaries.
4. **Verification & troubleshooting** — exact test commands and failure recovery pointers.

Preserve the project's existing dense technical register; this specialist
changes what is claimed and where it lives, not the voice.

## 4. Finish line

End the turn by listing each claim class you verified (commands run, paths
checked, tests named) and any claim you left explicitly unverified. See
[the authoring reference](../../.context/references/verified-docs/authoring.md)
for the claim-verification checklist and sink rules.
