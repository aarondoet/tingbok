---
"tingbok": minor
---

Added the text of attachments to the search, when an installed plugin reads it: files are then found by what they say, by everyone who may download them. The search section of the plugin settings shows how many files were read, and two new settings limit their size and the time to read them.

For plugin authors: `builtin:search` has `query` and `registerExtractor`, and its results can be replaced with `builtin:search/ResultRow`. `ctx.plugins.extend` registers something with another plugin on every instance, also while that plugin is off. Use it instead of registering again on `plugin.enable`.
