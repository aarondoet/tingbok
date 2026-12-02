---
name: bridge-fuzz-debug
description: Reproduce, shrink and fix a failure of the collaboration convergence harness or the visual-source bridge fuzz tests.
---

# Debug a bridge or convergence fuzz failure

The convergence harness runs N simulated clients doing random visual and source edits, with offline, reordered and duplicated delivery, undo and redo, and checks that every client converges to the same canonical text, and that the visual view always equals `parse(text)`.

1. **Get the seed.** fast-check prints `seed` and `path` on failure. Re-run only that case:

   ```ts
   fc.assert(property, { seed: <seed>, path: "<path>", endOnFailure: true, verbose: 2 });
   ```

2. **Shrink.** Keep the shrunk counterexample (fast-check shrinks by default); write it down as a list of operations per client.
3. **Turn it into a regular test.** Add a deterministic unit or integration test that replays exactly those operations, and watch it fail. Keep it as a regression test.
4. **Locate the layer:**
   - texts diverge between clients → the Yjs layer or the server's update log (ordering, dedup, compaction);
   - texts agree but the visual view differs from `parse(text)` → the bridge mapping (positions, node boundaries);
   - canonical form changes on a no-op → the serialiser (`document-format.md`);
   - undo restores the wrong range → undo scopes or the structured-edit patch.
5. **Fix at the root**, never by special-casing the counterexample. Run the harness with more runs (`numRuns: 10_000`) before committing.
6. `npm run verify`.
