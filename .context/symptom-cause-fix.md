# Veles operational notes
@META tier=3 | owner=grounded-prm-debugger | last_verified=2026-11-06

Keep project observations and actionable local constraints here. Template bootstrap
history and benchmark results are maintained with the separate template.

| Area | Observed symptom | Verified cause / status | Action / probe |
| :--- | :--- | :--- | :--- |
| Application TypeScript | Both suites stop before assertions with `ERR_INVALID_TYPESCRIPT_SYNTAX` | Malformed generated generics/unions in protocol and kernel source | Repair declarations, then run `rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-m1.test.ts`. Application behavior remains unverified. |
| Graph index | Database rejected as belonging to another repository root | Copied cache retained template paths; backup/rebuild restored local queries | Regenerate the ignored index per checkout and confirm against source. |
| MCP context startup | Relative `cwd = ".."` yielded no context tools | Client launched outside checkout; inherited working directory restored four tools | Open the client at the repository root and verify discovery. |
| Browser routing | A prompt condition alone did not add a browser category to MCP suggestions | MCP had hardcoded categories; browser lookup now shares condition keywords | Run the five Python checks and verify live lookup after client restart. |
