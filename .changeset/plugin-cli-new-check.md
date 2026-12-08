---
"tingbok": minor
---

Added `tingbok-plugin new <namespace>:<name>`, which writes a plugin from a template into a new folder outside any Tingbok checkout. The folder has a `.gitignore`, its messages in English and German, and a dependency on the plugin SDK of the same release. Added `tingbok-plugin check`, which fails when a plugin folder holds a host file (`plugins.local.ts`, `plugins.config.ts`, `.env*`, `.dev/` or `build/`) or a `file:` dependency pointing into a host checkout. With `--host <path>` it also runs the host's plugin checks: the manifest, its `apiVersion` against the host's SDK and the public-API snapshot.
