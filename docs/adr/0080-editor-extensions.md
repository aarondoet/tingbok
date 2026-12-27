# ADR 0080: Editor extensions of plugins

- Status: accepted
- Date: 2026-12-26

## Context

The plugin contract had `ctx.ui.editor.extension(extension: unknown)`, and nothing read it. Plugins need to add keys, completions, decorations and views of their blocks to both editors. The form of a block in the visual editor also had a special case for the reminder of a todo in the host, which no other plugin could have.

Facts that shaped the design:

- **The Markdown text is the document** (ADR 0050). The visual editor shows a projection of it, and `VisualBridge` writes the edits of the view into the text. A node type the projection does not know, or a change of the view that the bridge does not see, makes the two editors disagree.
- **The visual editor is a plain ProseMirror view**, not an editor of Tiptap, so there is no Tiptap extension to hook into.
- **ProseMirror and CodeMirror compare classes.** An extension that was built with its own copy of the libraries does not work.
- **The client entry of every enabled plugin runs on every page.** An entry that imports the editor libraries makes every page load them.

## Decision

**An extension has a visual part and a source part, each a module that is loaded when an editor of that kind opens**: `extension({ visual?: () => import(…), source?: () => import(…) })`. The default export is a function that gets the protocol, the locale, the time zone, the read-only state and a way to speak to screen readers.

**The visual part gives ProseMirror plugins and node views by block type, and no schema.** Plugins with `appendTransaction` or `filterTransaction` are refused, because both act on the view's state without the bridge. An extension changes the text by dispatching a transaction, which the bridge writes like an edit of the user. The source part is any CodeMirror extension: there the text itself is edited, so nothing can disagree.

**The SDK's entry `@tingbok/plugin-sdk/editor` hands out the host's libraries.** They are optional peers of the SDK. A plugin in a repository of its own has the SDK and these libraries in its own `node_modules`, for its types and tests. The build therefore resolves the SDK, its peers and the libraries under the editors from the app only (`resolve.dedupe`, `src/lib/plugin-runtime/build/shared.ts`), also when a plugin brings its own.

**Extensions are added one after the other.** One that cannot be loaded, that breaks a rule or that the editor does not take is left out and reported in the console, and the others stay. A node view that throws gives way to the host's view.

**The control of a single field is a component**: `fieldWidget(lang, field, component)`. It is mounted in the scope of its plugin and gives way to the generated control when it fails. The reminder of a todo is now such a control of `builtin:todos`.

Alternatives that were rejected:

- *Extensions as values in the client entry*: simpler to write, but every page would load both editors.
- *Node and mark types of plugins*: they would need a Markdown form and a projection. A plugin adds a block type through its syntax contribution instead.
- *`appendTransaction` with a check of the result*: the check would have to repeat the work of the bridge for each transaction.

## Consequences

- The editors open without waiting for extensions, so those appear a moment later.
- The major versions of ProseMirror and CodeMirror are part of the plugin contract: a new major version is a breaking change of the SDK.
- A ProseMirror plugin that throws later, while somebody types, is not caught. Installed plugins are trusted, and catching it would need a wrapper around every hook of ProseMirror.
- The convergence fuzz also runs with an extension that keeps state, draws decorations and changes the text.
