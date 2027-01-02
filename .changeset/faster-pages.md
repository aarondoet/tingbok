---
"tingbok": minor
---

Changed how pages load: each page now downloads only the code and the texts that it needs, so most pages start with about a third of the JavaScript they had before. Plugins can load their components on demand too, with `lazy` from `@tingbok/plugin-sdk/client` (see "Loading components on demand" in the plugin guide). Plugins that import their components directly keep working.

Upgrade: if you develop a plugin, change `svelte()` in its `vitest.config.ts` to `svelte({ compilerOptions: { experimental: { async: true } } })`, or its component tests fail with "Cannot use `await`".
