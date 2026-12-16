---
"tingbok": minor
---

Added the ability for a plugin to observe the events of another plugin with `ctx.hooks.after("<ns>:<name>/<event>", handler)`. A plugin may observe its own events and those of the plugins it declares as dependencies; any other event is refused when the plugin starts. Delivery is the same as for other after hooks: at least once, through the outbox.

Fixed: an event a plugin emits stored its payload as a JSON string instead of an object.
