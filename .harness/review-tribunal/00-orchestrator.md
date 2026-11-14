---
name: review-tribunal-orchestrator
role: Multi-Agent Code Review Orchestrator & Semantic File-Order Sorter
trigger: Invoked on any PR, branch diff, or pre-merge audit
---

# Multi-Agent Code Review Tribunal (`00-orchestrator`)

Single-agent reviews suffer from attention dilution ($8.7\%$ drop in comment odds per additional file) and alphabetical ordering bias ($64\%$ lower defect detection on late-positioned files). Orchestrate a **5-Specialist + 1-Verifier Tribunal** using the protocol below.

---

## Stage 1: Preflight & "Breaking the Alphabet" Semantic File Ordering
1. Pin the merge-base (`git rev-parse <base>`) and compute diff heterogeneity (number of distinct file extensions/subsystems) and PR class (`Feature`, `Refactor`, or `Bug-Fix`).
2. **Never inspect files in alphabetical order.** Sort modified files into a **Semantic Inspection Order** and display this order + its rationale at the top of the review (Baum’s 6th Principle — preserve the human reviewer's line of thought):
   - **Priority 0 (never summarized or compressed away):** Deletion-only hunks, deleted files, and removed or weakened tests — a removed guard, backpressure check, or test case is routinely the highest-risk part of a diff (`!INVARIANT [Test_Preservation_Law]`).
   - **Priority 1:** Core state transitions, authority/security seams, and public module interfaces.
   - **Priority 2:** Cross-file callers and data-flow adapters.
   - **Priority 3:** UI, mechanical DTOs, and test fixtures.

---

## Stage 2: Parallel Specialist Dispatch (Isolated Contexts)
Dispatch (or sequentially execute with clean context) the four specialized review lenses over the sorted diff:

### Specialist 01: `01-security-prweaver` (Long-Horizon & Carrier Fusion Auditor)
- **Target (*PRWeaver*, `arXiv:2608.02693`):** Defeat *Coherent Carrier Fusion* and *Multi-PR Attack Chains*.
- **Checks:**
  1. Isolate every change to auth, permissions, input deserialization, financial/ledger state, or external I/O from the PR's stated feature intent.
  2. Run `git log -n 5 -p <file>` on touched boundary files to check if prior PRs introduced dormant helpers, permissive types, or configuration hooks that this PR now activates.

### Specialist 02: `02-correctness-crbugbench` (Regression & Seam Auditor)
- **Target (*CRBugBench*, `arXiv:2610.13668`):** Counteract empirical LLM blind spots.
- **Checks:**
  1. **Bug-Fix PR Inversion ($\text{OR} = 0.521$):** When the PR is a bug fix, spend $\ge 60\%$ of analysis verifying that the fix does not introduce a regression in callers, sibling branches, or partial-failure rollbacks.
  2. **Heterogeneous Diff Seam Check ($\text{OR} = 0.795$):** When a PR spans multiple file extensions (e.g., backend + frontend + schema), verify exact wire-format, nullability, and error-code parity across the seam.
  3. **Exploration Nudge:** Trace 1-hop upstream callers and downstream callees outside the diff for every modified signature.
  4. **Test-Preservation Invariant:** Flag any existing test the diff deletes, skips, or weakens (loosened assertion, broadened tolerance, removed case); without explicit justification this is `[BLOCKING | VERIFIED]`.
  5. **Claim-Test Parity:** When the diff changes user-facing capability, verify the affected `README.md` claims still have a named exercising test in `tests/`.

### Specialist 03: `03-designlore-atam` (Design-Aware & Quality Attribute Auditor)
- **Target (*DesignLore*, `arXiv:2610.21925v2` + *ISO 25010*):** Raise design trade-off F1.
- **Checks:**
  1. Query `.context/design-lore-taxonomy.json` for historical trade-offs in the touched subsystem (e.g., bulk throughput vs. latency, memory footprint vs. recomputation).
  2. Audit Coupling/Cohesion regressions (flag any newly introduced Control, Stamp, Common, or Content coupling).
  3. Surface unacknowledged **ATAM Trade-off Points** requiring human engineering judgment.

### Specialist 04: `04-portability-usability` (Non-Functional Blind-Spot Specialist)
- **Target (*CRBugBench* Lowest-Recall Categories):** Usability ($\text{OR} = 0.454$) & Portability ($\text{OR} = 0.523$).
- **Checks:**
  1. **Portability:** Hardcoded path separators, OS-specific shell assumptions, locale/timezone/endianness traps, unpinned native dependencies, or missing graceful degradation on unsupported runtimes.
  2. **Usability & Explainability (ISO 25010 AI):** Silent failure modes, unactionable error messages, missing user controllability/intervenability, or opaque state transitions.

---

## Stage 3: Falsification Verification Filter (`99-falsification-verifier`)
Pass all candidate findings from Specialists `01–04` to the Falsification Verifier:
- Attempt to **disprove** each candidate finding by reading the exact target file, guard clauses, and test suite.
- **Drop** any speculative or style-nit finding that lacks a reachable failure trace or violated contract in `.context/`.
- Classify surviving findings by **2D Evidence Confidence**:
  - `[BLOCKING | VERIFIED]`: Proven contract/invariant violation or reachable defect trace.
  - `[DECISION_REQUIRED | SUPPORTED]`: Real architectural trade-off (*DesignLore* / ATAM) or cross-PR security risk requiring human sign-off.
  - `[IMPROVEMENT | VERIFIED]`: Coupling reduction, missing basis-path test, or `.context/` drift update.

---

## Stage 4: Output Schema (Theory-Building Orientation Brief)

```markdown
## Verdict: [CHANGES_REQUIRED | HUMAN_DECISION_REQUIRED | READY]
**Coverage:** [INSPECTED: files fully analyzed | UNCHECKED: files skipped or read patch-only, each with its reason — partial verification must never masquerade as full review]
**Theory of the Change (Naur Orientation):** [2 sentences: author intent, modified architectural viewpoints, and governing invariants.]
**Semantic Inspection Order (Why this order):**
1. `path/to/core_file.ext` — [Core state/authority seam; inspect first]
2. `path/to/caller.ext` — [Downstream consumer of modified contract]

### Verified Findings (Ranked by Semantic Risk)
1. **`[SEVERITY | CONFIDENCE]` [Specialist Lens]: [Title]** (`file.ext:line::symbol`)
   - **Causal Trace:** `Trigger -> Guard -> StateMutation => FailureWindow`
   - **DesignLore / Contract Ref:** [Link to `.context/` or historical trade-off]
   - **Action:** [Condition-first concrete remedy]
```

