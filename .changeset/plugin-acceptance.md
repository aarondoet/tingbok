---
"tingbok": minor
---

Fixed pages that did not open when two entries of the navigation led to the same address.

Added failed background jobs to the log: a warning when a job runs again, and an error when it failed for the last time.

For plugin authors: `@tingbok/plugin-sdk/builtin/<name>` has the types of each built-in plugin's exports, so a plugin in its own repository can use them. `ctx.permissions.allows` also answers for one protocol or meeting type, an editor extension can call its plugin's actions, and `ctx.settings` has the types of the settings in the manifest.

For plugin authors: dates in the SDK's types were `any` in a plugin's own repository, and are Temporal types now. A ProseMirror plugin gets the metadata of a transaction that also changes the text. The plugin guide lists everything the server and the client context offer. After you add or remove a plugin with variables of its own, the first start of `npm run dev` already knows them.
