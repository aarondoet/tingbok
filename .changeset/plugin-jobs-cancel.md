---
"tingbok": minor
---

Added `ctx.jobs.cancel(name, { key })` to the plugin SDK. A plugin can remove its own queued jobs under a key, for example a delayed reminder that is no longer needed. Jobs that are already running are never stopped, and the key can be used again afterwards. The call resolves to the number of jobs it cancelled.
