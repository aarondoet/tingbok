# ADR 0084: How plugins change protocols

- Status: accepted
- Date: 2026-12-27

## Context

Plugins could write one front matter key, the blocks of one type, or text at the end of an agenda item, and could create a planned protocol with a list of titles. An import, a chat bot or an assistant needs more: any part of the text, a protocol with its text, and the steps from a planned protocol to a published one. Installed plugins are trusted, but what a plugin changes by itself should not surprise an admin (owner, 2026-12-26).

## Decision

**One general edit** (`ctx.protocols.edit`). The plugin gets a draft of the text with operations for the front matter, the agenda, blocks and the whole text, and changes it synchronously inside the write. The host writes only the lines that differ, as one update of the shared document with its author. The operations are in the SDK and work on an engine: the app's parser in the app, a simple one that reads line by line in the test kit.

**The buttons' own steps** (`create`, `changeStatus`, `publish`, `unpublish`). They call the functions behind the app's buttons, with the same permissions, hooks and publishing checks. `create` replaces `createPlanned` and also takes a text.

**Whose rights apply** follows ADR 0081. For a user, the user's permissions decide. The draft shows internal parts, so an edit also needs the right to read them, and a locked agenda holds the user as in the editor.

**At system level the manifest declares it**: `protocolAccess` lists `edit`, `create` and `lifecycle`. The host refuses a system-level write without it, and the plugin page shows it to admins before they enable the plugin.

**Some rules hold for the system too**: a publishing or published text is not changed, a publish passes the checks, hooks run, and forbidden nesting is refused. The system may change a locked agenda.

**The audit log names the plugin**: as the actor at system level, else in the entry of the user or key it acted for. Changing a text is a new entry, `core:protocol.edited`.

Alternatives that were rejected:

- *Declaring writes for a user too*: the user's rights already limit them, and admins would see a list that says little.
- *A list of edit operations as data* instead of a function: a plugin would have to read the text first and could write to one that has changed since.
- *Whole texts only*: every plugin would need a parser of its own to change one heading.

## Consequences

- `change` runs while the protocol's write lock is held, so a slow one delays other plugins' writes to the same protocol.
- The declaration is enforced on the API. Plugins run in the server's process, so it informs and prevents mistakes; it is not a sandbox.
- `builtin:meetings`, `builtin:motions` and `builtin:calendar` write at system level and declare it.
- The test kit's draft knows only headings and fenced blocks, so a plugin that depends on finer syntax tests against the app.
- `attachments` joined the list in B18, for `ctx.attachments.add` and `remove`.
