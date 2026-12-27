---
"tingbok": minor
---

Added that plugins can change the whole text of a protocol, create protocols with a text, and start, compile, reopen, publish and unpublish them. When a plugin does this for a user, the user's permissions apply. When it does so by itself, it must declare it, and the plugin page shows what it declares before you enable it. The audit log names the plugin with every change.

For plugin authors: `ctx.protocols.edit`, `create`, `changeStatus`, `publish` and `unpublish`, and `protocolAccess` in the manifest. `ctx.protocols.create` replaces `createPlanned`.
