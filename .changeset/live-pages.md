---
"tingbok": minor
---

Added live updates for plugins: a plugin can tell the pages that are open, on every instance, that something changed, and they fetch the new state at once instead of asking every few seconds.

Upgrade: the pages use a WebSocket at `/live`. If your reverse proxy passes on WebSockets only for `/collab/`, add `/live` as in the examples in `deploy/`. Without it everything keeps working, but such pages update more slowly.
