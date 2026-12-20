# ADR 0047: Structured edits and the ID assignment pass

- Status: accepted
- Date: 2026-12-08

## Context

Every structured edit is a text patch through `applyStructuredEdit()` (ADR 0004). The ID assignment pass is one such edit: it gives nodes without an identifier a new one, and writes that identifier back into the text as a system edit (a protocol's items get their IDs on save, and a guest in the attendance list gets an id from the people plugin).

Three things needed decisions beyond the patch itself:

- `applyStructuredEdit` must parse and serialise the text, so it needs the syntax registry. The API listed in the spec has no registry parameter.
- The ID pass is asynchronous, because `identity.assign()` runs on the server and may use the database, while the patch must apply to the text as it is at the moment of the write.
- The front-matter binding `attendees[*]` matches every object entry, but only guest entries (`{ guest: … }`) take an ID. Person entries (`{ person: … }`) must not get one. Task lines (`- [ ] …`) have status characters that core owns, so the pass cannot find their namespace from the status.

## Decision

**The patch.** `applyStructuredEdit(ytext, edit, origin, registry)` in `src/lib/syntax/edit.ts` parses the current text of `ytext`, runs the edit on the tree (it may mutate the tree, or return a new one), serialises the result with the source text (so regions the edit did not touch are copied verbatim) and writes the difference into `ytext` in one transaction with `origin`. The difference is one contiguous replacement between the common prefix and the common suffix, so it is minimal for a single change, and nothing is written when the text is unchanged. The registry is the fourth parameter: the parse and the serialiser need it, and it follows the registry-first order of the spec's other functions.

**Positions.** An edit that changes a node marks that node and its ancestors as rewritten (`markRewritten`). The serialiser never copies a rewritten node, but it keeps the blank text between a rewritten node and its neighbours from the source, using the node's position, so an edit to the front matter does not add a blank line after it.

**The ID pass.** `assignIds(ytext, registry, options, origin)` is asynchronous. It works in rounds. Each round parses the current text, collects the nodes that need an ID (in document order), asks the owner for an ID for each one through `identity.assign()`, and then applies the IDs in one synchronous patch against the text at that moment. The patch assigns the IDs to the nodes that still lack one, in order; surplus IDs are dropped, which leaves a gap in that namespace's sequence. A round that writes nothing ends the pass. Namespaces with `identity.activation: 'compile'` are skipped unless the pass runs in `compile` mode.

Where an ID lives:

- a block whose namespace is its own (no `at`): the `id` key of the block's front matter;
- a task line: its `{#id}` attribute, for the namespace whose contribution sets `identity.taskLines`;
- an entry of a front-matter list (`identity.at.frontmatter` or `identity.attach.at.frontmatter`, for example `attendees[*]`): the `id` key of the object entry.

**Decision for entries (owner's `assign` decides).** The binding stays `attendees[*]`. The pass offers every object entry without an `id` to the owning namespace's `assign()`, and the owner returns `undefined` for an entry that is not its kind. The people plugin returns `undefined` for a person entry and creates a guest for a guest entry. No spec text changes.

**Decision for task lines (contract addition).** The SDK's `Identity` gains `taskLines?: boolean`. A namespace that sets it owns every task line without an `{#id}`. The registry rejects a second owner of task lines, as it rejects a second owner of a namespace. The todo plugin (P8-5) sets it.

**Contract changes in `@tingbok/plugin-sdk`:**

- `Identity.assign(ctx)` returns `Promise<string | undefined>`. `undefined` means that the node or entry gets no ID. Before, it always returned a string; the entry binding needs the refusal.
- `Identity.taskLines?: boolean`, as above.
- `SaveContext` carries the namespace, the kind of node (`block`, `taskline` or `entry`), and for a block its `lang`, for an entry the list key and the entry's data.

No snapshot of the SDK is stored in the repository. The plugin API snapshots (ADR 0042) are generated from each plugin, so none needs an update here.

## Consequences

- One patch path serves editors, shorthand, forms and ID assignment, with one set of invariants and one undo story (ADR 0004).
- Race safety: the IDs are allocated before the write, but the write re-reads the text. A concurrent edit that removes a node leaves its ID unused, which costs one number in that namespace's sequence. Sequences have gaps; no ID is ever reused.
- Typing at the same place at the same time: the pass writes with a Yjs client ID above those of the editors (`yieldToTyping`), so an ID at the end of a line always comes after the letters typed there. The compile job also waits for a pause in the typing (decided 2026-12-20).
- A declined entry is offered again in each round that writes something. This costs an extra `assign()` call per round for person entries, and the people plugin's `assign()` does nothing for them.
- The ID pass writes only the nodes it names. Other text is untouched, and the edit is attributed to the origin it is given (the `system` origin for ID assignment).
- The task-line rule needs the todo plugin to set `taskLines`. Until P8-5, task lines get no IDs from the pass.
- The pinned Yjs release candidate (`@y/y` 14.0.0-rc.30) has no `Y.Text` class: the shared text type is its `Node` export (`YNode`), with the `insert`, `delete` and `toString` methods the patch uses, and `doc.transact(fn, origin)` for the transaction. `applyStructuredEdit` takes that type, which is the `Y.Text` of the spec under this release.
