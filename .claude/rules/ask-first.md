# Ask first

This rule overrides every other instruction in this repository.

Stop and ask the project owner (with the `AskUserQuestion` tool; if it is unavailable, a plain-text question and a pause) **before**:

1. **Resolving an open decision.** Anything listed as open in `docs/open-questions.md`, or any other decision the documentation leaves open. Ask when the first task that depends on it is reached.
2. **Deviating.** Any departure from the documented design or the agreed task: a different version, flag or dependency; skipping, merging or reordering work; changing a data model, a public API or the plugin contract; relaxing a MUST (100% coverage, accessibility, atomicity, statelessness, a banned API).
3. **Acting on a contradicting fact.** A verification fails, or a library cannot do what the design assumes.
4. **Choosing between readings.** A real ambiguity where two reasonable readings lead to materially different implementations.

How to ask: one short message with the context, the options, the consequences of each, and a recommended option. Batch related questions.

After the answer:

- Record it in `docs/decisions.md` as one line (date, decision, and the facts others must know), and add an ADR in `docs/adr/` for architectural choices (see the `write-adr` skill). Task order, sequencing and implementation details are not recorded there.
- Continue with the task.

If nobody can answer (an unattended run): mark the task **blocked** in `docs/progress.md`, do not guess, and continue with independent work.

Not worth asking: implementation details the documentation already fixes, internal naming, and local structure inside a module.
