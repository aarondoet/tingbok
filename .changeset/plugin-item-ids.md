---
"tingbok": minor
---

Added for plugin authors: `ctx.protocols.issueIds` gives new IDs for motions, todos and other numbered items, and the draft of `ctx.protocols.edit` lists the IDs in a text (`ids`) and changes them together with the references to them (`renameIds`), and puts text in the place of a block (`replaceBlock`). A plugin that brings in a text from elsewhere can so give its items numbers of this instance.
