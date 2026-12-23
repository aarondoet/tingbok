---
"tingbok": minor
---

Added `ctx.datasets.register` to the plugin SDK. A plugin describes each of its data sets: what it is called, whether its records belong to persons, protocols or meeting types, how old each record is, the format of its exported data, and how to list, export, delete or anonymise, and import the records. The coming retention, data export and person export features will work on these descriptions. Nothing changes for users and administrators yet.

For plugin authors: the testkit's `host.datasets` calls the datasets as the application does, and `datasetChecks` checks a dataset's paging, filters, export, purge, import and dry runs.
