---
"tingbok": minor
---

Changed the rights of plugins: what a plugin does for a user can no longer go beyond that user's own rights, unless the plugin asks for more on purpose.

For plugin authors: the methods of `ctx.protocols`, `ctx.types`, `ctx.access`, `ctx.permissions` and `ctx.datasets` no longer take an `actor`; they answer for whoever your code runs for. Use `ctx.asSystem`, `ctx.asUser` or `ctx.asAnonymous` to change that, and `host.as` in tests. `ctx.types.readableBy` is now `ctx.types.readable`.
