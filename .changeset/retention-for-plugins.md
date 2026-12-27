---
"tingbok": minor
---

Added legal holds and objections of plugins to the retention page: it names the plugin that holds a protocol, and says why a plugin keeps a marked record. Webhooks can report purged records and changed holds.

For plugin authors: `builtin:retention` has `holdSet`, `holdLift` and `isHeld`, asks `record.before-purge` before a run purges a record, and reports `records.purged`, `hold.set` and `hold.lifted`.
