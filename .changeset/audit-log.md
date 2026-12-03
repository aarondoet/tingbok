---
"tingbok": minor
---

Added an audit log. Tingbok now records sign-ins, sign-outs, failed sign-ins, changes to a user's groups at the identity provider, and signing out on other browsers, each with who, when and from which address. Entries are saved together with the change they describe, are linked so that a changed or removed entry can be detected, and can only be deleted through the new purge command `node build/audit-purge.js --older-than-days N`.

New optional settings: `AUDIT_RETENTION_DAYS` (the age the purge command uses when none is given; unset by default, so entries are kept) and `DB_AUDIT_PURGE_USER` with the secret `DB_AUDIT_PURGE_PASSWORD`, a separate database login that is the only one allowed to delete audit entries. Without it, the login that migrates the database purges.
