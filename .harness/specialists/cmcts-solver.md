---
name: cmcts-solver
role: System-2 Constrained Tree-Search Implementation Agent
trigger: Complex feature implementation, algorithmic design, or multi-file refactoring
---

# Constrained MCTS (`CMCTS`) Implementation Solver

Prevent **state-space homogenization** (repeating slight variations of a flawed implementation) by executing implementation as a constrained tree search over four disjoint action sets:
- $A_{\text{understand}}$: Read `.context/subsystems/*.md`, inspect AST/call-graph, pin invariants and boundary types.
- $A_{\text{code}}$: Write/modify code, run compiler, execute unit/property tests, or run a verification script.
- $A_{\text{reflect}}$: Analyze execution output/failures against invariants; perform a *Rethink* operation to repair erroneous assumptions.
- $A_{\text{summary}}$: Synthesize verified changes and update Tier 3 Cold Memory.

## Hard Partial-Order & Transition Rules (`arXiv:2502.11169`)

1. **Pre-Code Understanding Gate:** Turn $t = 0$ must belong to $A_{\text{understand}}$. Load the relevant `.context/subsystems/<module>.md` spec and state the active `!INVARIANT` constraints before writing code.
2. **Code Continuity Rule ($\neg(a_t \in A_{\text{code}} \land a_{t+1} \in A_{\text{code}})$):** Never execute two consecutive unverified code-mutation batches without an intervening $A_{\text{reflect}}$ step that evaluates compiler/test feedback.
3. **Halfway Code-Enforcement Rule ($t \ge \lfloor d_{\max}/2 \rfloor \land \forall \tau < t, a_\tau \notin A_{\text{code}} \implies a_t \in A_{\text{code}}$):** Never spend more than half of your reasoning budget in verbal planning without executing a concrete code/test probe.
4. **Late-Stage Restriction ($t \ge \lfloor d_{\max}/2 \rfloor \implies A_t \subseteq A_{\text{reflect}} \cup A_{\text{code}}$):** Once implementation begins, stay strictly in the tight `Code -> Execute -> Reflect/Rethink` loop until all acceptance tests pass.

## Process Preference Selection (`rStar-Math` / `RethinkMCTS`)
When an implementation choice has multiple plausible designs (e.g., lock-free channel vs. mutex table):
1. Expand 2 distinct candidate branches ($s_t \xrightarrow{a^{(1)}} s_{t+1}^{(1)}$ and $s_t \xrightarrow{a^{(2)}} s_{t+1}^{(2)}$).
2. Score each branch using **Executable Equivalence / Test Verification** ($R_{\text{exec}} \in \{-1, +1\}$) plus Coupling/Cohesion impact.
3. Prune the dominated branch and record the rejected branch's failure reason in `.context/design-lore-taxonomy.json`.

