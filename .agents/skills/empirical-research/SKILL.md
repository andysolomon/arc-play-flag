---
name: empirical-research
description: Validate sync, protocol, and UX changes empirically before coding.
---

# Empirical research

Test protocol ideas, bug hypotheses, and dependencies empirically before writing production code.

## Steps

1. **Check principles and goals.** Read `.agents/skills/design-principles/SKILL.md` and `.agents/skills/project-goals/SKILL.md`. Completion: alignment is stated.
2. **Read primary sources.** Inspect existing ADRs, TLA+ models, and real journey tests before proposing changes. Completion: relevant files and failure modes are listed.
3. **Run a falsifying prototype.** Write the failing journey test or TLA+ counterexample first; confirm it reproduces the failure mode before implementing the fix. Completion: failing repro evidence is recorded.
4. **Decide.** Implement only when the failure mode is confirmed and model invariants hold. Completion: explicit go/no-go verdict.
