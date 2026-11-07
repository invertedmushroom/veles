# Veles troubleshooting
@META tier=3 | owner=grounded-prm-debugger | status=NO_ACTIVE_INCIDENTS_RECORDED

Record reproducible Veles runtime failures with verified causes and recovery
checks here. Current implementation gaps belong in `plan.md` and the owning
subsystem contracts. Reusable harness launch and compatibility constraints are
in `subsystems/tooling.md` and the client adapter contracts.

| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |
| :--- | :--- | :--- | :--- |
| `SYS-UI` (`src/ui/preview-sandbox.ts`, `src/ui/VelesWorkbenchApp.tsx`) | Real Chromium `<iframe sandbox="allow-scripts">` drops `veles:preview` `postMessage` diagnostics (`Waiting for opaque-origin postMessage diagnostics...`) even though iframe scripts execute. | Setting `iframe.srcdoc` parses HTML asynchronously in Chromium; synchronous `contentWindow.postMessage({ channel: "veles:host-init", generation })` fires before the iframe's `message` listener attaches, leaving the iframe's generation stale. | Wire `frame.onLoad` (`iframe.onload`) in `PreviewSandboxHost.mountPreview` to re-send `veles:host-init` after `srcdoc` finishes loading and key preview remounts on `fileHashes["index.html"]`; verified via `rtk proxy npm run test:browser`. |
| `SYS-INFERENCE` & `SYS-KERNEL` (`src/inference/openai-compatible.ts`, `src/kernel/gateway-client.ts`) | Live browser Worker run with `openai / gpt-4o` immediately transitions `#3 CheckpointCommitted -> #4 RunInterrupted` (`gateway_disconnected_safe_to_retry`) before any network request completes. | Assigning `this.fetchImpl = globalThis.fetch` and invoking `this.fetchImpl(endpoint, ...)` binds `this` to the adapter instance instead of `DedicatedWorkerGlobalScope`, causing Chromium Web IDL to throw `TypeError: Failed to execute 'fetch' on 'WorkerGlobalScope': Illegal invocation` (whereas Node `undici` ignores `this`). Additionally, OpenAI rejects tool names containing `.` (`workspace.write_file`). | Wrap default `globalThis.fetch` in an arrow function `(url, init) => globalThis.fetch(url, init)` so `this` remains `globalThis`, and normalize `.` $\leftrightarrow$ `__` in `OpenAICompatibleAdapter` (`toWireToolName` / `fromWireToolName`). |
