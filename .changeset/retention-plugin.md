---
"tingbok": minor
---

Added the Retention plugin: it deletes old data by rules that an administrator sets, for protocols (by status and meeting type), accounts nobody uses, files that nothing links any more, and people no other data names, whose personal data is removed. Nothing is deleted without a rule. Before a rule is turned on, the page shows how many records are due. A daily run marks records, and they are deleted only when a grace period (30 days by default) has passed. Records can be exempted, a legal hold keeps a protocol from every deletion, and a list shows what each run did.

Upgrade: the Retention plugin is new on existing instances and starts disabled. Enable it in the plugin administration and set the rules on its page. A forgotten person's old name, email and note stay in the audit log until its entries are purged (`AUDIT_RETENTION_DAYS`).
