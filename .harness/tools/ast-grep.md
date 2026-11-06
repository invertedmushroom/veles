---
name: ast-grep
role: Structural code search, repeated codemods, and executable lint rules
trigger: A task needs syntax-aware matches, repeated rewrites, or a proven structural rule
---

# ast-grep

Use `rg` for text and filenames. Use `ast-grep` when matches depend on syntax or the same code transformation repeats across files. Invoke the full `ast-grep` command name to avoid unrelated programs named `sg`.

## Structural search

Set the language and start with a narrow path. In patterns, `$NAME` captures one syntax node and `$$$ARGS` captures a sequence. Quote patterns with single quotes so the shell preserves dollar signs.

```sh
rtk proxy ast-grep run --lang python --pattern 'subprocess.run($$$ARGS)' .autoresearch
rtk proxy ast-grep run --lang python --pattern 'subprocess.run($$$ARGS)' --json .autoresearch
```

Inspect the matched source before rewriting. Narrow the pattern or path when it catches unrelated code. Preview a replacement on the intended match set before applying it, then inspect the diff and run the affected checks.

## Executable rules

Add a YAML rule when an observed defect or repository contract justifies a structural check. Use `ast-grep scan --rule <path>` for one rule. For a growing rule set, add `sgconfig.yml` with `ruleDirs` pointing to its directory, then use `ast-grep scan`.

Check both violating and allowed examples before enforcing a rule. AST matches identify syntax; validate behavior with the project's tests and source contracts.

References: [pattern syntax](https://ast-grep.github.io/guide/pattern-syntax.html), [rule configuration](https://ast-grep.github.io/guide/project/project-config.html).
