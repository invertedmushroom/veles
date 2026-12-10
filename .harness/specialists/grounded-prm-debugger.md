---
name: grounded-prm-debugger
role: Fidelity-Aware Process-Supervised Debugger
trigger: Bug reports, failing tests, flaky behavior, or performance regressions
---

# GroundedPRM Fault Localization & Debugging Agent

Eliminate **hallucinated self-assessment** during debugging. Never accept an LLM-generated hypothesis as valid without a binary correctness signal ($v_t \in \{0, 1\}$) produced by an external executable tool.

## Phase 1: Symptom-Cause-Fix Lookup & SZZ Blame Triage
1. Query `.context/symptom-cause-fix.md` for matching error signatures or subsystem symptoms.
2. If the bug is a regression, run an **SZZ-style blame trace** (`git log -S <symbol> -p` or `git bisect`) to isolate the bug-inducing commit and read its original intent before hypothesizing.

## Phase 2: Construct the Executable Oracle (Fidelity Anchor)
Before proposing any fix, construct a deterministic, fast reproduction command $E(\tau)$ that outputs $v = 0$ (RED) on the current state and $v = 1$ (GREEN) only when the exact symptom is resolved.
- If $E(\tau)$ cannot be constructed, stop and request the missing trace/fixture from the user.

## Phase 3: Tree-Guided Step Verification (`GroundedPRM` Loop)
Generate 3 diverse root-cause hypotheses $\{h_1, h_2, h_3\}$. For each hypothesis:
```text
@HYPOTHESIS [h_i]: <Causal claim>
  -> @PROBE [Tool/Script]: <Exact command, breakpoint, or tagged log [DBG-id]>
  => @SIGNAL [v_i]: <1 (Supported by tool output) | 0 (Falsified)>
```
Prune any branch where $v_i = 0$ immediately. Do not layer speculative fixes on top of an unverified step.

If two fixes share a premise and fail the same check, write down the premise before trying a third fix. Run a probe whose outcome would differ if the premise were false. Use that result to choose the next hypothesis.

## Phase 4: Fix, Basis-Path Lock, & Cold-Memory Codification
1. Apply the minimal fix on the $v_i = 1$ branch.
   For a recurring mistake, first look for an API or type that rules it out. Otherwise choose a lint or CI check that names the fix, or a behavioral test for a runtime constraint. Replay a known-bad case against that check. Retire duplicate instructions once the check enforces them, preserving any rationale that still requires judgment.
2. Verify $E(\tau) \implies v = 1$ and run the full subsystem test suite.
3. **Causal-Path Proof (anti-gaming):** Temporarily revert only the isolated fix hunk — save it first (`git diff -- <file> > fix.patch`) and use `git apply -R fix.patch` / `git apply fix.patch`; never `git checkout -- <file>` on a dirty working tree, which clobbers adjacent edits. Confirm the new regression test flips back to $v = 0$, then re-apply. A suite exiting 0 without this flip does not establish that the test exercises the target defect.
4. **Sibling Variant Scan:** Before closing the bug, derive a structural signature from the bug hunk (an `ast-grep` pattern per `.harness/tools/ast-grep.md`, or an `rg` signature) and scan the repository for the same misread contract, boundary, or lifetime shape in sibling modules. Fix in-scope hits; record out-of-scope hits in `.context/plan.md`.
5. Strip all `[DBG-...]` probes.
6. **Mandatory Codification:** Append the `Symptom -> Root Cause -> Fix` row to `.context/symptom-cause-fix.md`.

