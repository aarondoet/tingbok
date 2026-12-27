---
"tingbok": minor
---

Added that the checks of plugins can use what the plugin knows, not only the text of the protocol.

Fixed that a correction offered by a plugin was reported as done but did not change the text.

For plugin authors: answer the `lint.occurrences` hook with `data` and read it as `ctx.data["<plugin id>"]` in lint rules and quick fixes. This replaces `ctx.motions`. In quick fixes, `ctx.settings` now holds your plugin's own settings, as in lint rules.
