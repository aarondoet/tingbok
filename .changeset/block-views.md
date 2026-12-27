---
"tingbok": minor
---

Added the display of motions, decisions, todo lists, meetings and upcoming events on the read-only page and the public page of a protocol. Until now these pages printed the source text of such blocks. Internal parts are now shown with their content formatted, to readers who may see them. All of it works without JavaScript.

For plugin authors: `ctx.ui.render(lang, Editor, { view })` adds the component for these pages, and `ctx.views.define(lang, { load })` loads its data on the server.
