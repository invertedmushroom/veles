# Veles operational notes
@META tier=3 | owner=grounded-prm-debugger | last_verified=2026-11-06

Keep project observations and actionable local constraints here.

| Area | Observed symptom | Verified cause / status | Action / probe |
| :--- | :--- | :--- | :--- |
| Template/Veles synchronization | Veles lacks Google registration and shared client/provider/static regressions; template validation asks for Veles contracts | Generic harness files and application-owned documents diverged between the two repositories | Import shared adapters/configuration/tests and `uv.lock`; retain Veles's application requirements, omit blank scaffolds, and remap imported lore IDs. Both static validators and both 73-test Python suites pass. |
| Application TypeScript | Both suites stop before assertions with `ERR_INVALID_TYPESCRIPT_SYNTAX` | Fixed 2026-11-06: 9 declarations across protocol/kernel had generic defaults dropped (`<TPayload unknown>`) and union pipes displaced to annotation end (`Promise<X null |>`, `Record<string, Uint8Array string |>`) | Sweep grep tokens: pipe-before-close endings and `TPayload unknown`; repair declarations; run `rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-m1.test.ts` (9/9 green). |
| Graph index | Database rejected as belonging to another repository root | Copied cache retained template paths; backup/rebuild restored local queries | Regenerate the ignored index per checkout and confirm against source. |
| MCP context startup | Relative `cwd = ".."` yielded no context tools | Client launched outside checkout; inherited working directory restored four tools | Open the client at the repository root and verify discovery. |
| Browser routing | A prompt condition alone did not add a browser category to MCP suggestions | MCP had hardcoded categories; browser lookup now shares condition keywords | Run the five Python checks and verify live lookup after client restart. |
