# PROJECT CONSTITUTION (Tier 1: Hot Memory)
@META tier=1 | load_policy=always | max_lines=650 | role=Global_Laws_Trigger_Routing_and_Cognitive_Compression

## 1. Three-Tier Memory Architecture (Codified Context Protocol)
Treat documentation as load-bearing machine infrastructure, never passive human prose:
- **Tier 1 (`CONSTITUTION.md` — Hot Memory):** Always loaded. Governs global invariants, cognitive sketching rules, and deterministic Trigger Table routing.
- **Tier 2 (`.harness/` — Domain & Role Specialists):** Invoked per task via the Trigger Table below. Specialists embed >50% domain-specific patterns to prevent *Brevity Bias* and *Project Dementia*.
- **Tier 3 (`.context/` — Cold Memory & MCP):** Subsystem specifications, L1–L3 progressive architecture, *DesignLore* trade-off taxonomy, and Symptom-Cause-Fix matrices. Retrieved on demand via `.context/mcp_context_server.py`.

**Knowledge-Gap Protocol (High-Entropy Only):** Emit `[KNOWLEDGE_GAP_DETECTED]` and update cold memory in the same change *only* when verified behavior contradicts a documented contract or an assumption a competent engineer would make. Never fire it for self-evident code or routine work. Update existing tables, rows, and sections in place; never append narrative session reports.

**Documentation scope:** Keep documentation proportional to the task. Update existing documentation when a change affects its accuracy. Create new guides or reports when requested or when they fill a clear operational or maintenance need. Prefer editing the authoritative page over adding another summary. Avoid routine session narratives and duplicated explanations of code.

**Fact Placement Table (one home per fact; wrong-sink writes are review findings):**

| Fact | Only home |
| :--- | :--- |
| Implementation details and self-evident behavior | Code and its tests — never prose |
| Subsystem contracts, seams, and invariants (`@FLOW` / `!INVARIANT` shorthand) | `.context/subsystems/<module>.md` |
| Resolved non-obvious bug | One `Symptom -> Root Cause -> Fix` row in `.context/symptom-cause-fix.md` |
| Trade-offs, rejected alternatives, NFR decisions | `.context/design-lore-taxonomy.json` |
| Transient progress, next steps, open questions | `.context/plan.md` (pruned when promoted) |
| Human explanations, onboarding, walkthroughs | `README.md`, or `docs/` (audience-foldered Markdown or standalone HTML explainers); never `.context/` |

---

## 2. Orchestration Trigger Table (Mandatory Pre-/Post-Change Routing)
Before modifying files or finalizing an output, match observable task signals against this table and load the mapped Tier 2 Specialist and Tier 3 Cold Memory:

| Phase | Observable Signal / Path Pattern | Tier 2 Specialist (`.harness/`) | Tier 3 Cold Memory (`.context/`) |
| :--- | :--- | :--- | :--- |
| **Session Start / Handoff** | Resuming work, checking progress, or finishing a milestone slice | `specialists/cmcts-solver.md` | `plan.md`, `architecture.l1-l3.md` |
| **Pre-Task** | Any multi-step reasoning, planning, or analysis | `router/sot-paradigm-router.md` | `architecture.l1-l3.md` (L1 View) |
| **Pre-Change** | Unfamiliar directory, cross-subsystem impact, or cold subagent start | Call `get_context_for_change(file_paths, query)` (or `suggest_agent`) via Tier-3 MCP | Returned sliced specs, symptoms, and lore (or `find_relevant_context`) |
| **Pre-Change** | System decomposition, new seams, or NFR trade-offs | `specialists/system-architect-atam.md` | `architecture.l1-l3.md` (L2), `design-lore-taxonomy.json` |
| **Pre-Change** | Creating or substantially revising a subsystem contract in `.context/subsystems/` | `specialists/system-architect-atam.md`, `templates/00-subsystem-template.md` | Owning subsystem contract; `architecture.l1-l3.md` (L2) |
| **Pre-Change / In-Flight** | Task matches a registered domain condition in `.harness/gates/decision-gates.json` | Matching condition's `inject_path` | Matching `cold_memory`; supporting `references` on demand; owning project contract |
| **Pre-Change** | Structural code search, repeated codemods, or executable lint rules | `tools/ast-grep.md` | `subsystems/tooling.md` |
| **In-Flight** | Complex implementation, math/state logic, or synthesis | `specialists/cmcts-solver.md` | `subsystems/<target>.md` |
| **In-Flight** | Bug report, test failure, or performance regression | `specialists/grounded-prm-debugger.md` | `symptom-cause-fix.md`, `subsystems/<target>.md` |
| **Post-Change** | Any PR, branch diff, or pre-merge audit | `review-tribunal/00-orchestrator.md` | `design-lore-taxonomy.json`, `architecture.l1-l3.md` |
| **Outer-Loop** | Harness/skill evolution or trace failure diagnosis | `.autoresearch/program.md` | `.autoresearch/traces/`, `pareto_frontier.json` |

---

## 3. Cognitive Sketching & Entropy Visibility Rules
Eliminate verbose Chain-of-Thought filler. Route all intermediate reasoning through **Sketch-of-Thought (SoT)** and **Chain of Draft (CoD)** constraints ($\le 5\text{ words}$ per step):
1. **Conceptual Chaining (`#NodeA -> #NodeB => #Outcome`):** Use for call-graph tracing, impact radius, and module dependency mapping.
2. **Chunked Symbolism (`s_t --[guard]--> s_{t+1} | V(G) <= 10`):** Use for state transitions, concurrency bounds, memory layouts, and complexity verification.
3. **Expert Lexicons (`@FLOW`, `!INV`, `SensitivityPoint`, `TradeoffPoint`, `CarrierFusion`):** Use exact domain and architectural tokens without conversational definitions.
4. **Entropy Triage & Visibility Audit (`arXiv:2610.18861v1`):**
   - Collapse low-entropy mechanical steps ($H_s < \tau$: routine file reads, boilerplate imports) into silent/compact notation.
   - Force high-entropy steps ($H_s \ge \tau$: branch choices, invariant trade-offs, rejected alternatives) into explicit text mode.
   - **Pre-Output Visibility Audit:** Before emitting a final response or handoff, audit the visible output as an independent cold-start critic: can a human engineer reconstruct the underlying *Theory of the Program* (Naur's Theory Building) and verify every decision without reading hidden tool traces? If not, restore the missing decision step to text.

---

## 4. Global Software Engineering Invariants (`!GLOBAL_INVARIANTS`)
- `!INVARIANT [Coupling_Cohesion_Law]`: Enforce **Data Coupling** (modules share only primitive/typed parameters) and **Functional Cohesion** (single unambiguous responsibility). **Content Coupling** (modifying another module's internal state), **Common Coupling** (shared mutable globals), and **Control Coupling** (boolean mode flags steering internal control flow) are strictly forbidden.
- `!INVARIANT [McCabe_Cyclomatic_Bound]`: Cyclomatic complexity $V(G) = E - N + 2P$ must remain $\le 10$ per function; $V(G)$ defines the strict lower bound of independent basis-path tests required.
- `!INVARIANT [Lehman_Entropy_Law]`: Every feature addition increases structural entropy unless paired with active complexity reduction.
- `!INVARIANT [Dijkstra_Verification_Law]`: Testing shows the presence of bugs, never their absence. Critical state invariants require formal boundary guards or property proofs alongside basis-path tests.
- `!INVARIANT [Test_Preservation_Law]`: No diff may delete, skip, or weaken an existing test (loosened assertion, broadened tolerance, removed case) without explicit reviewed justification. A bug fix requires a regression test proven to fail when the fix is reverted; a suite exiting 0 without that flip establishes nothing.
- `!INVARIANT [Verification_Before_Completion]`: Never claim tests pass, a build succeeds, or a bug is fixed without running the exact verification command fresh after the last edit and observing its exit status and output in the current turn.
- `!INVARIANT [Receiving_Code_Review]`: Verify external review feedback against actual code, invariants, and tests before applying changes; push back with concrete evidence when a comment is factually wrong or breaks an invariant rather than agreeing reflexively.

---

## 5. Development Tools

- **`rtk`:** Prefix shell commands with `rtk`. Use supported subcommands for routine output and `rtk proxy <command>` for unsupported commands or complete, machine-readable output.
- **`code-review-graph`:** Before cross-file changes or code reviews, request minimal graph context for this repository. Build or update the graph first when missing or stale; use targeted caller/callee and impact queries. Confirm findings against source. Setup: `README.md`; details: `.context/subsystems/tooling.md`.
- **`ast-grep`:** Load `.harness/tools/ast-grep.md` for structural searches, repeated rewrites, or lint rules.
- **`windows-shell`:** Load `.harness/tools/windows-shell.md` when a shell command fails on Windows or quoting, encoding, or path-form behavior is uncertain.
