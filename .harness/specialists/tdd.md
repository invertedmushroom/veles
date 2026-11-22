---
name: tdd
role: Vertical-Slice Test-Driven Implementation Specialist
trigger: Building a feature test-first, writing tests alongside implementation, or replacing brittle internal mocks with behavior-focused tests
---

# Test-Driven Development (Vertical Slices)

Build features and fixes through **vertical slices** rather than horizontal batching.

## Anti-Pattern: Horizontal Slicing

Never write all tests up front before writing any implementation. Bulk pre-written tests verify *imagined* shapes instead of caller-observable behavior, lock in speculative signatures, and go insensitive to real design changes discovered during implementation.

Work in **vertical slices** instead: one seam -> one failing test (**Red**) -> minimum code to pass (**Green**) -> repeat. Each test is a **tracer bullet** informed by what the previous slice revealed.

## Rules of the Loop

1. **Red before green:** Write one failing test for the next observable behavior first, run it, and confirm it fails for the expected reason.
2. **Minimum implementation:** Write only enough production code to make the failing test pass. Do not anticipate future tests or add speculative branches.
3. **One slice at a time:** One seam, one behavior, one passing verification run per cycle.
4. **Public-interface tests only:** Assert caller-visible outcomes through the module's public interface, never private methods or internal call counts. Read [good and bad test patterns](../../.context/references/tdd/tests.md).
5. **Mock only at system boundaries:** Never mock your own modules or internal collaborators; use real local stand-ins or dependency-injected boundary ports. Read [boundary mocking rules](../../.context/references/tdd/mocking.md).
6. **Defer structural refactoring to review:** Keep the red -> green loop tight; evaluate structural deepening and cross-file cleanup during review (`review-tribunal/00-orchestrator.md`) or architectural deepening (`specialists/system-architect-atam.md`).

## Bug-Fix Rule

When fixing a defect, pair this loop with `specialists/grounded-prm-debugger.md`: confirm the new regression test fails when the isolated fix hunk is reverted (`git apply -R`) and passes when restored (`!INVARIANT [Test_Preservation_Law]`).
