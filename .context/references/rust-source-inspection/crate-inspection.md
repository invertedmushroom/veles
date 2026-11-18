# Crate, feature, and callback inspection

Reusable manual for the
[rust-source-inspection specialist](../../../.harness/specialists/rust-source-inspection.md).
These are dependency-inspection patterns; project guarantees remain in the
owning subsystem contracts.

## Resolved source and features

- Capture the consuming manifest/package, active toolchain, target, and feature
  options from the failing command or project configuration. Include
  `--no-default-features` or `--all-features` when used; workspace features may
  require `package-name/feature-name` qualification.
- Join the dependency's `packages[].id` to `resolve.nodes[].id`; use the matching
  `manifest_path` to locate its source. Registry directories, Git checkouts, and
  local patches can contain different versions with the same package name.
  Treat package IDs as opaque identifiers.
- `packages[].features` describes declared features; `resolve.nodes[].features`
  reports features enabled in the resolved graph. `--no-deps` omits the resolve
  graph, so it cannot establish dependency feature activation.
- Metadata includes all target platforms unless narrowed with
  `--filter-platform <triple>`; `cargo tree` uses the host by default and accepts
  `--target <triple>`. Match the relevant target and feature options explicitly.
- Feature resolution can differ across normal/build/dev dependencies and the
  packages or Cargo command selected. Metadata cannot represent every separate
  compilation unit's feature set. Confirm conclusions with the affected
  `cargo check` or test invocation.
- Use `--locked` when inspecting an existing maintained lockfile. When no lockfile
  exists, follow the project's resolution workflow and make dependency changes
  explicit. Add `--offline` only when the required sources are cached; a missing
  cache entry does not establish an API mismatch.

Sources: [Cargo metadata](https://doc.rust-lang.org/cargo/commands/cargo-metadata.html),
[Cargo tree](https://doc.rust-lang.org/cargo/commands/cargo-tree.html),
[compilation-unit feature representation](https://doc.rust-lang.org/cargo/reference/unstable.html#unit-graph).

## Trait and generated-code boundaries

- Inspect the exact method declaration and matching `impl` blocks. Distinguish
  inherent methods from imported extension traits and blanket implementations;
  check bounds and visibility before adding conversions or imports.
- When an apparently implemented trait is rejected, inspect duplicate crate
  versions and the origin of both types and traits. Identically named symbols
  from different resolved crate versions need not be interchangeable.
- Check `cfg(feature)`, target guards, and build-script configuration at the
  declaration and implementation. A symbol's presence in source does not prove
  it is available to the selected target/features.
- For `include!` or generated handles, inspect `build.rs` and the actual
  generated files used by the build. Produce missing output through the
  project's normal build command; do not substitute another checkout's output.

## Callback and channel handoff

- Read closure and lifetime bounds from the resolved SDK. Verify whether
  borrowed event/context values expire when the callback returns, and construct
  an owned payload when delivery outlives that borrow. Check the payload's
  thread-transfer bounds as well as its ownership.
- Construct, use, and release thread-affine resources on their owning thread.
  Transfer suitable owned data or stable IDs to the frame/tick loop.
- When callbacks must return promptly, use a non-blocking handoff with an
  explicit overflow policy. For Crossbeam, handle `TrySendError::Full` and
  `TrySendError::Disconnected` separately; neither is successful delivery.
- A bounded queue needs capacity and overload behavior; an unbounded queue
  needs a justified backlog bound and a consumer drain budget. Zero-capacity
  channels are rendezvous channels, not buffers.
- Cloning a Crossbeam receiver creates another consumer of the same stream,
  not a broadcast subscription. Use one receiving owner when ordered processing
  is required, or an explicit broadcast design when each subscriber needs an
  event. Verify other channel libraries against their own resolved semantics.
- Check shutdown order, outstanding callbacks, sender/receiver destruction,
  and the lifetime of resources referenced by queued IDs.

Sources: [Crossbeam channel sharing and channel types](https://docs.rs/crossbeam-channel/latest/crossbeam_channel/),
[Crossbeam non-blocking send](https://docs.rs/crossbeam-channel/latest/crossbeam_channel/struct.Sender.html#method.try_send).

## Verification evidence

- Use the project's existing focused check/test command with the affected
  manifest/package, target, feature, and lockfile selection.
- Type or dispatch questions need a compiler probe of the actual consumer;
  delivery, queue overflow, ordering, and teardown need runtime evidence.
- Cross-compilation establishes compilation for that target. When its runtime
  is unavailable, identify the untested behavior explicitly.
- Report the resolved version and source path, relevant symbol or feature guard,
  exact command and result, and remaining verification gaps. Record durable
  project facts using the constitution's Fact Placement Table.
