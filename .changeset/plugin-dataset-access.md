---
"tingbok": minor
---

Added `datasetAccess` to the plugin manifest: a plugin that declares `"read"` or `"purge"` can read, or read and purge, the data sets of Tingbok and of other plugins through `ctx.datasets`. The plugin administration shows which plugins may do that, and every purge is in the audit log.

For plugin authors: a data set can name its records with `title`, and `bulkExport: false` keeps one that is rebuilt from the protocols' text out of the data export.
