# Meta-Harness & Skill Evolution Agenda (`program.md`)
@META role=Outer_Loop_Harness_Optimizer | algorithm=GEPA_Pareto_MetaHarness

## 1. Separation of Authority (Karpathy Autoresearch Invariant)
- **LOCKED EVALUATOR (`.autoresearch/prepare_and_eval.py`):** Strictly **READ-ONLY**. Never modify task fixtures, grading logic, or test assertions.
- **MUTABLE TARGETS (`.harness/**/*.md`, `CONSTITUTION.md`):** You may mutate specialist prompts, trigger tables, and action-space constraints to maximize task pass rates and reduce token cost.
- **DIAGNOSTIC FILESYSTEM (`.autoresearch/traces/`):** Contains raw execution logs, diffs, compiler outputs, and scores from all prior candidates.

Evaluator infrastructure maintenance may extend process/trace integration with
regression tests. During optimization, the evaluator, fixtures, and grading checks
remain fixed; changing launch plumbing does not authorize weakening assertions.

## 2. Iterative Evolution Loop (Meta-Harness + GEPA)
For each optimization iteration:
1. **Sample from Pareto Frontier (`pareto_frontier.json`):** Select a non-dominated harness candidate $\Phi_k$ that excels on a subset of tasks but fails on target task $x_i$.
2. **Counterfactual Trace Inspection:** Use `rg` / file reads on `.autoresearch/traces/<run_id>/` to inspect the exact command log and diff where $\Phi_k$ failed. Never guess from summary scores alone.
3. **Classify Failure via GEPA Orthogonal A/B/C Taxonomy:**
   - `Category A (System/Topology)`: Lost context across handoff, missing tool flag, timeout, or un-wired check.
   - `Category B (Role/Specialist)`: Specialist ran and produced output, but missed a boundary check or skipped an ATAM/CRBugBench rule.
   - `Category C (Reasoning Fallacy)`: `Partial_Verification_Treated_As_Full`, `Absence_Of_Evidence_Treated_As_Evidence_Of_Absence`, `Spurious_Fact_Introduced_At_Summarization`, or `Premature_Completion`.
4. **Propose Surgical Harness Mutation ($\Phi_k \to \Phi'$):** Edit the specific `.harness/` file responsible for the classified failure.
5. **Evaluate & Update Pareto Set ($D_{\text{pareto}}$):** Run `uv run .autoresearch/prepare_and_eval.py --candidate <id>`. Retain $\Phi'$ in `pareto_frontier.json` if and only if it improves minibatch performance without regressing non-dominated Pareto instances.

## 3. Opt-in behavioral task adapters

`.autoresearch/tasks.example.json` demonstrates three separate skill-evaluation
dimensions. Copy it to `tasks.json` and configure `runner.local.json` explicitly
before enabling headless model runs. See the
[browser evaluation guide](../.context/evals/typescript-browser-apps/EVALUATION.md)
while that optional domain pack is installed. Remove its task entries if removing
the pack. `--check-only` never launches these commands.

Tasks accept `test_argv` (preferred, no shell) or legacy `test_command` (shell),
and an optional `timeout_sec`. Each failing, missing, or timed-out executable
scores zero with retained logs; invalid task configuration fails evaluation.
Keep evaluation conditions fixed across candidates, inspect raw traces, and
distinguish fake-runner regression results from actual model performance.

