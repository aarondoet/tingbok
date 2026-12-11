# ADR 0052: The front-matter form is a node of the visual model, and its edits are structured edits

- Status: accepted
- Date: 2026-12-11

## Context

A protocol's front matter (its core keys, declared fields and plugin keys) is YAML at the top of the text. The visual editor must show it as a form generated from the effective schema (`effectiveSchema`), and the form's edits must keep the YAML comments and the key order (ADR 0004, ADR 0047).

Two facts constrain the design:

- The bridge projects the protocol's top-level `yaml` node to a `rawBlock`, so the front matter is shown as plain text and has no form. Block types already have a form node view (ADR 0050), whose front matter is an attribute of the block's node.
- The block forms of P5-7 wrote their data back with a fresh `stringify` of the parsed object. That drops the YAML comments and can reorder keys.

## Decision

- **The protocol's front matter is a node.** The schema gains one top-level node, `protocolFrontMatter`, an atom in the block group. It holds the front matter's YAML source in an attribute and is projected from the top-level `yaml` node. A front matter that does not read stays a `rawBlock`, as before. Its node view is the generated form.
- **One form, one write path.** The form for the protocol and the forms of the block types are one generated component. It reads the fields from the Valibot schema: a key is required when its schema is not optional, a choice when it is a `picklist`, a checkbox for a boolean, a number input for a number, and a list for an array.
- **Edits are structured edits.** A form change calls `VisualBridge.editFrontMatter`, which runs `applyStructuredEdit()` on the Yjs text with the session's origin. The edit finds its target by its top-level index and the YAML source the form read, and writes nothing when either no longer matches (a compare-and-set, so a concurrent text edit cannot be overwritten). The YAML is changed through the `yaml` Document API, so comments and key order are kept.
- **Undo and collaboration.** Form edits use the session origin and are undoable like text edits (ADR 0051). The node view updates from the text, as it does for source edits.

## Consequences

- The YAML of an edited front matter is written in the canonical layout of the serializer: one space before an end-of-line comment, however the text was aligned before. Comments and key order survive; only the alignment of comments changes.
- Removing the last key of a block's front matter removes the front matter. The protocol keeps an empty `---` block, and so does a block whose body would otherwise be read as front matter (a `bare: yaml` block).
- The visual model's node set grows by one node. The invariant of ADR 0048 (the view equals the projection of the text) holds: the form's attribute is the front matter's text.
- The block forms of P5-7 change their write path. Their tests check that comments and key order survive.
- The form does not validate what the user types. The schema is checked when the text is indexed and linted, as for source edits, so an invalid value is reported as a diagnostic rather than refused by the form. The form marks the required keys.
