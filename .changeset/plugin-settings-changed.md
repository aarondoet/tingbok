---
"tingbok": minor
---

Added a core `settings.changed` hook for plugins. It runs in the same transaction as a change to a plugin's settings and carries the names of the changed keys, never their values. A plugin receives it for its own settings and for the settings of the plugins it declares as dependencies, so a plugin that caches values derived from its settings can drop them when an administrator changes a setting.
