# Good and Bad Tests

## Good Tests (Behavior-Focused)

Test observable behavior through the module's public interface so tests survive internal refactoring.

- **Public surface only:** Call public entry points and assert returned values, emitted events, or state observable through another public method.
- **Describe WHAT, not HOW:** Name tests after caller outcomes (`"rejects expired lease on write"`), not internal helper invocations (`"calls leaseValidator.check"`).
- **One logical behavior per test:** Keep each test focused on a single invariant or scenario so failures pinpoint the broken contract.
- **Real collaborators inside the boundary:** Exercise real domain modules together rather than stitching together mock return values.

```typescript
// GOOD: verifies behavior through public interface
test("createUser makes user retrievable", async () => {
  const user = await createUser({ name: "Alice" });
  const retrieved = await getUser(user.id);
  expect(retrieved?.name).toBe("Alice");
});
```

## Bad Tests (Implementation-Coupled)

Tests coupled to internal structure break during harmless refactors and pass when real integration breaks.

Red flags:
- Mocking internal collaborators or sibling modules you own
- Testing private helpers directly instead of the public seam that uses them
- Asserting exact call counts or call ordering on internal spies
- Bypassing the public interface to inspect internal storage or private fields directly
- Writing a full test suite before any production code exists (horizontal slicing)

```typescript
// BAD: coupled to internal wiring and private storage details
test("checkout calls paymentService.process once", async () => {
  const spy = vi.spyOn(paymentService, "process");
  await checkout(cart, payment);
  expect(spy).toHaveBeenCalledTimes(1);
});
```
