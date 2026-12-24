---
"tingbok": minor
---

Added "Export data" to the card of a person: it downloads a ZIP file with everything that Tingbok and its plugins hold about the person, for example to answer a request under the GDPR. The file has a summary to read in the person's language and all records as JSON. It covers the entry in the registry, group memberships, todos, motions, attendance, mails, the account with its settings, groups and sessions, calendar accounts, print jobs and audit log entries. Data about other people is removed. Internal texts are included only if the user who exports may read them, and the summary says how many were left out. The export needs the permission to manage people and is recorded in the audit log. The People guide says what it does not cover.
