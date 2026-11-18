---
name: rust-source-inspection
role: Resolved-crate, feature-graph, and Rust SDK boundary verification specialist
trigger: Rust crate behavior, trait dispatch, feature activation, generated bindings, or callback bounds are unclear or disputed
---

# Rust Source Inspection

Inspect the resolved crate source and the failing build's configuration whenever
compiler diagnostics, documentation, or API recall leave integration behavior
uncertain. Follow the project's owning contracts and inspect only the relevant
dependency and execution boundary.

## 1. Resolve the dependency and build context

Identify the consuming manifest/package, toolchain, target, and feature-selection
flags. Carry the same feature selection through inspection and verification;
the following templates assume an existing, current lockfile:

```powershell
rtk proxy cargo metadata --format-version 1 --locked --manifest-path <consumer/Cargo.toml> --filter-platform <target-triple>
rtk proxy cargo tree --locked --manifest-path <consumer/Cargo.toml> --target <target-triple> -e features -i <crate@version>
```

Filter metadata to the matching package ID, version, `manifest_path`, and resolve
node. Read the source beside that manifest, including Git and path overrides.
Use `resolve.nodes[].features` for graph-enabled features; `packages[].features`
lists declared features. Metadata and tree output guide inspection; they do not
prove the exact compilation-unit configuration. See
[resolved source and features](../../.context/references/rust-source-inspection/crate-inspection.md#resolved-source-and-features).

## 2. Inspect dispatch, feature gates, and generated code

Search the resolved source for the exact method, trait implementations, and
`#[cfg(...)]` guards. Check inherent methods, extension traits, blanket
implementations, and duplicate dependency versions before changing imports or
bounds. Follow generated modules through their build script and actual output.
Use `<ConcreteType as TraitName>::method(...)` to probe ambiguous dispatch. See
[trait and generated-code boundaries](../../.context/references/rust-source-inspection/crate-inspection.md#trait-and-generated-code-boundaries).

## 3. Verify callback ownership and handoff

Read the SDK's exact `Fn`/`FnMut`/`FnOnce`, `Send`/`Sync`, and lifetime bounds.
Establish whether callback arguments or context are borrowed, cached, or valid
only for one invocation. Convert borrowed data to owned payloads before handoff;
cloning a reference alone does not extend its lifetime.

For callback-to-loop delivery, define capacity, full/disconnected behavior,
consumer drain budget, ordering, and teardown. Keep thread-affine handles on
their owning thread and transfer suitable owned payloads or IDs. See
[callback and channel handoff](../../.context/references/rust-source-inspection/crate-inspection.md#callback-and-channel-handoff)
for channel-specific traps.

## 4. Verify the affected path

Run `rtk cargo check -p <consumer-package>` with the failing build's manifest,
target, feature, and lockfile options. When behavior involves delivery,
backpressure, ordering, or teardown, also run a focused runtime test on the
relevant platform; compilation alone does not establish these properties.

Finish with the resolved crate version/source, relevant symbol or guard, exact
verification command, result, and any unchecked runtime path. See
[verification evidence](../../.context/references/rust-source-inspection/crate-inspection.md#verification-evidence).
