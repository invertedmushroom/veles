---
name: correct
role: Recurring Mistake Audit & Structural Enforcement Specialist
trigger: Handling /correct, auditing repeated contributor or agent mistakes, or encoding a structural guardrail for a recurring failure class
---

# Prevent recurring mistakes

Start with the correction or subsystem the user named. Use commit diffs, reverted changes, or review examples to find two independent occurrences of the same mistake. Record the offending change and the contract it violated for each. A fix and its revert describe one incident. If the history supports only one incident, report it as such and handle any requested individual fix.

For each recurring class in scope, identify the decision that allowed both mistakes. Prefer a single owner, API, or type that makes the invalid state impossible. If callers can still express it, enforce the constraint where it is observable: author an `ast-grep` rule (see `.harness/tools/ast-grep.md`, validated with `ast-grep scan --rule` or `sgconfig.yml`) or a lint/configuration check that names the supported replacement, or add a behavioral test that exercises the entry point where a user or caller experiences the failure. Keep prose for decisions that require judgment.

Validate the enforcement with the **same check** on a real historical bad input and its corrected counterpart. Use an isolated fixture or worktree to preserve current edits. Confirm the bad case fails for the expected reason and a legitimate neighboring case still passes. If the required client or historical input is unavailable, report exactly which case remains unverified.

Report each class, its two occurrences, the enforcement location, and the replay command and results. When the failure class is non-obvious, record it as one table row (`| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |`) in `.context/symptom-cause-fix.md` citing both incidents and the mechanical check. Retire duplicate instructions covered by the check and retain any rationale the check cannot express.
