---
"tingbok": minor
---

Added a shared context for plugin hooks. `before` and `wrap` handlers now receive a context object that is shared by all handlers of one call, so a plugin can leave helpers or precomputed values for plugins that run later without adding them to the payload. For a point that has both kinds of handler, the `before` handlers run first, then the `wrap` handlers. Plugins can type their values by extending `HookContext`.
