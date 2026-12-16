---
"tingbok": minor
---

Added deprecation notices to the plugin API. A plugin author marks an exported member `@deprecated` in the release before removing or changing it. The version check of `plugin-versions` and `tingbok-plugin check` then accepts the removal without a warning; skipping the notice only prints a warning, and the major version bump is still required from 1.0 on. Hook points, permissions and settings keys can be marked deprecated in the same way. Plugins at version 0.x may still change their API at any time, as before.
