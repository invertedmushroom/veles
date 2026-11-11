# Package, declaration, and runtime inspection

Reusable manual for the
[typescript-source-inspection specialist](../../../.harness/specialists/typescript-source-inspection.md).
Evidence precedence: resolved implementation source, then bundled declarations,
then a minimal runtime probe. Documentation and recall only generate hypotheses.

## Resolve the installed surface

- `rtk proxy npm ls <pkg>` shows the resolved version and whether multiple
  copies are installed; nested duplicates mean `require.resolve` from the
  consumer's directory is the only trustworthy entrypoint.
- `node -e "console.log(require.resolve('<pkg>'))"` resolves the `require`
  condition; bundlers and `import` may select a different file through the
  `exports` map's conditional entries (`import`, `require`, `browser`,
  `node`, `types`, `default`).
- An `exports` map hides files that exist on disk: a deep import that works in
  the editor can fail at runtime with `ERR_PACKAGE_PATH_NOT_EXPORTED`. Read
  `node_modules/<pkg>/package.json` before adding a deep import.
- `types`/`typings` and `exports["."].types` can point at declarations for a
  different module format than the runtime entry (`main` vs `module`); check
  both when types and behavior disagree.

## Declaration drift

- Bundled `.d.ts` declarations are hand-maintained or generated separately from
  the shipped `.js`; the implementation is the behavioral authority. When they
  disagree, note the declaration drift in the change or the owning contract.
- `@types/<pkg>` packages version-lag the runtime package; `npm ls <pkg>
  @types/<pkg>` exposes the skew. A type error against a current runtime API is
  often stale declarations, not a wrong call.
- Search declarations and implementation together:
  `rtk proxy rg -n "symbolName" node_modules/<pkg>` and read the matching
  `.d.ts` overloads next to the `.js` definition.
- Generic overload resolution follows declaration order in the `.d.ts`; an
  unexpected inferred type usually means an earlier overload matched, not a
  compiler bug.

## Compiler lib boundaries

- `node_modules/typescript/lib/lib.dom.d.ts` and `lib.webworker.d.ts` define
  disjoint global surfaces; code shared between the main thread and a Worker
  only type-checks against the intersection the active `tsconfig.json` `lib`
  array selects.
- A symbol that exists at runtime but not in the selected `lib` files is a
  configuration gap, not a missing feature: fix `lib`/`target`, do not cast.
- Per-folder `tsconfig.json` files (app vs worker vs node scripts) are the
  supported way to give each runtime its own `lib`; one merged `lib` list
  silently legalizes main-thread APIs inside Workers.
- Verify which config governs a file with
  `rtk proxy npx tsc --showConfig -p <dir>`.

## Web IDL and Node boundary semantics

- Web IDL methods are `this`-sensitive: an unbound `fetch`, `postMessage`, or
  `addEventListener` extracted from its global throws `Illegal invocation` in
  browsers and Workers. Bind explicitly
  (`globalThis.fetch.bind(globalThis)`) or call through the owner object.
- Node's `fetch` comes from `undici` and ignores `this`, so the same unbound
  call succeeds in Node and hides the browser failure; probe in the failing
  environment, not a convenient one.
- Structured clone (`postMessage`, `MessagePort`) rejects functions, DOM nodes,
  and most class instances; transfer lists move, not copy. Verify payload
  shapes at the boundary instead of assuming serialization.
- Node version gates runtime flags: check the installed version's own help
  (`rtk proxy node --help`) or `process.features` before relying on a flag
  such as `--experimental-strip-types` or a permission-model option; flag
  names and defaults change across majors.

## Minimal runtime probes

- One-line existence/behavior probe:
  `rtk proxy node -e "console.log(typeof structuredClone, process.version)"`.
- Type-level probe: a scratch file plus
  `rtk proxy npx tsc --noEmit --pretty false <file>` confirms what the
  compiler, with the project's real configuration, accepts.
- Browser-only semantics (Web IDL binding, Worker globals) need a probe in the
  project's existing browser test runner; a Node probe cannot settle them.
- Record in the final report: resolved version, evidence path inside
  `node_modules/`, probe command, and probe output.
