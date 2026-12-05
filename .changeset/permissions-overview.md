---
"tingbok": minor
---

Added a permissions overview for administrators at `/admin/permissions`. It lists every permission the instance knows, with its rule, the permissions it implies and the ones it is implied by, where it is checked, and the groups that sign-ins have sent or that meeting type access lists name. An implication whose source is not registered is flagged, because it grants nothing.

Added an audit log viewer at `/admin/audit`. Administrators can filter the entries by actor, action, target and a range of days, open the details of one entry, download the filtered entries as CSV, and check that the hash chain is intact. The CSV file opens with a byte order mark, so spreadsheet programs read its special characters correctly.
