---
"tingbok": minor
---

Changed how pages load: each page now downloads only the code and the texts that it needs, so most pages start with about a third of the JavaScript they had before. Plugins can load their components on demand too, with `lazy` from `@tingbok/plugin-sdk/client` (see "Loading components on demand" in the plugin guide). Plugins that import their components directly keep working.
