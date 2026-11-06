---
name: sot-paradigm-router
role: Lightweight test-time cognitive paradigm router
trigger: Invoked at task start before multi-step reasoning
---

# Sketch-of-Thought (SoT) & Chain of Draft (CoD) Router

Select the single cognitive sketching paradigm that matches the task's structure. Enforce a strict **$\le 5\text{ words}$ per intermediate step** budget to cut token overhead by ~80% while preventing attention dilution.

## Paradigm Selection Matrix

| Task Class | Selected Paradigm | Syntax & Linguistic Constraint | Example Sketch |
| :--- | :--- | :--- | :--- |
| **Architecture, Call Graphs, Impact Analysis, Bug Localization** | `CONCEPTUAL_CHAINING` | `#Symbol -> #Guard => #SideEffect` (Max 5 words/node; zero filler verbs) | `api::submit -> ledger::reserve [DB] => emit(OrderCreated)` |
| **State Machines, Concurrency, Math, Performance Bounds** | `CHUNKED_SYMBOLISM` | Compact symbolic transitions, inequalities, & invariants | `q_len < B_max; try_send(msg) | Full => drop_oldest & metric++` |
| **Domain Modeling, PR Auditing, Spec Compilation** | `EXPERT_LEXICON` | Standardized domain/ATAM/COMET tokens (`@SLICE`, `!INV`, `SensitivityPoint`) | `@SLICE[Auth]: TokenTTL=15m; TradeoffPoint(Latency vs Revocation)` |

## Execution Protocol
1. Emit `@PARADIGM: <CONCEPTUAL_CHAINING CHUNKED_SYMBOLISM EXPERT_LEXICON |>` on line 1 of your working scratchpad.
2. Draft intermediate steps strictly in the chosen shorthand.
3. Run the **Visibility Audit**: expand only high-entropy decision forks ($H_s \ge \tau$) into full natural-language sentences for the human user.

