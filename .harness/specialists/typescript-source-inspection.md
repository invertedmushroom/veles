---
name: typescript-source-inspection
role: Installed-package, declaration-file, and Node runtime boundary verification specialist
trigger: Behavior of an installed npm package, bundled .d.ts declarations, compiler lib boundaries, or Node runtime flags is unclear or disputed
---

# TypeScript Source Inspection

Inspect the resolved package source, its bundled declarations, and the active
compiler or runtime configuration whenever diagnostics, documentation, or memory
of an API do not establish the integration's behavior. Verified evidence from
`node_modules/` and a minimal probe outrank training-data recall.

## 1. Resolve the installed surface

Identify the exact installed version and the entrypoint the toolchain actually
loads before reading any source:

```powershell
rtk proxy npm ls <pkg>
rtk proxy node -e "console.log(require.resolve('<pkg>'))"
```

Read the resolved package's `package.json` `exports`, `types`, and conditional
entries (`import`/`require`/`browser`/`node`) rather than assuming the API
shape. Follow
[resolving the installed surface](../../.context/references/typescript-source-inspection/package-inspection.md#resolve-the-installed-surface)
for exports-map and multi-version pitfalls.

## 2. Inspect declarations and implementation

Search the resolved package's `.d.ts` declarations and its runtime `.js`
implementation for the exact symbol in question:

```powershell
rtk proxy rg -n "interface Name|function name|export " node_modules/<pkg>/dist
```

Declarations and implementation can disagree; treat the implementation as the
behavioral authority and record the mismatch. When main-thread and Worker
globals diverge, compare `lib.dom.d.ts` against `lib.webworker.d.ts` under
`node_modules/typescript/lib/` and check which `lib` entries the active
`tsconfig.json` selects. See
[declaration drift](../../.context/references/typescript-source-inspection/package-inspection.md#declaration-drift)
and
[compiler lib boundaries](../../.context/references/typescript-source-inspection/package-inspection.md#compiler-lib-boundaries).

## 3. Check runtime boundary semantics

When behavior differs between the browser and Node, or between environments,
verify the boundary instead of guessing: Web IDL `this`-binding (`Illegal
invocation`), Node `undici` divergences, structured-clone limits, and the
active Node version's flags. See
[Web IDL and Node boundary semantics](../../.context/references/typescript-source-inspection/package-inspection.md#web-idl-and-node-boundary-semantics).

## 4. Verify with a minimal probe

Confirm the finding with a one-line `node -e` probe, a focused `tsc --noEmit`
check, or the project's existing test command before changing dependent code:

```powershell
rtk proxy node -e "<one-line probe>"
rtk proxy npx tsc --noEmit --pretty false
```

Finish by stating the verified version, the evidence file, and the probe
result. A plausible explanation without a resolved source path or probe output
does not establish the behavior. Patterns live in
[minimal runtime probes](../../.context/references/typescript-source-inspection/package-inspection.md#minimal-runtime-probes).
