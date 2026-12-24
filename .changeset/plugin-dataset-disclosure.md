---
"tingbok": minor
---

Added the export of a person's data to the plugin SDK. For plugin authors: a data set can belong to an account (the owner kind `user`), and its new `disclose` function answers a record as the person it is about may get it, without other people's data and without text the exporting user may not read. A data set without `disclose` is named in the export as not included. `summarize` now also gets the time zone, and `summarySection` writes such a summary. Plugins with `datasetAccess` can call `ctx.datasets.disclose`.

Upgrade: only for plugin authors. A plugin that keeps data about people should add `disclose` and `summarize` to its data sets.
