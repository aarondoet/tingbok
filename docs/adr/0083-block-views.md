# ADR 0083: Views of plugin blocks where a protocol is read

- Status: accepted
- Date: 2026-12-27

## Context

The read-only page and the public page of a protocol printed the blocks of plugins as their source, with fences and front matter. The components plugins had for their blocks could not be used there: they are for the editors, load their data through actions in the browser and hold forms. These pages have to work without JavaScript, the public page is the same for everybody and cached, and it must not show internal content.

## Decision

**A plugin registers a second component, the view** (`ctx.ui.render(lang, Editor, { view })`). It is rendered on the server and shows the block to a reader.

**A loader on the server gives it its data** (`ctx.views.define(lang, { load })`). It is asked once per page and block type with all blocks of the type, and it runs for the reader (ADR 0081): for the signed-in user on the protocol's page, and always for an anonymous visitor on the public page. The loaded data is part of that page's validator, so a cached page changes when the data does.

**Without a view the block is shown in a plain form**: its type, its fields and its text. The same happens when the loader fails, takes longer than three seconds, answers the wrong number of entries or something that cannot be sent to the browser. The page never waits for one plugin longer than that, and never shows the source.

**Internal fences are a part of the page.** What is inside an `internal` fence is shown like the rest of the text, blocks of plugins included, in a group with its public title. In the public version the group is empty.

Alternatives that were rejected:

- *One component with a mode*: every component would have to hide its controls and skip its calls for a visitor, and the public page would load the code of the forms.
- *HTML from a server hook*, as for PDFs: a plugin would write its markup a second time, without the components and messages of the app.
- *Data loaded by the browser*: nothing would be there without JavaScript, and the public page would need actions that a visitor may call.

## Consequences

- A loader decides what a reader sees. The conformance suite asks each one for a visitor and looks for internal text, and the confidentiality suite covers the loaders of the built-in plugins.
- A reader with internal access who opens the public version gets that version's text, and the plugins' data for their own rights. Only the public page shows exactly what a visitor sees.
- What a loader answers is in the page, also the parts the view does not show.
- When a view itself throws on the server, the page shows the plain form and is complete, but SvelteKit answers with status 500.
- A calendar block shows live events only in a draft and only to readers of internal parts; everybody else sees the list captured into the text, as before.
