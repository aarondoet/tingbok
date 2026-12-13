---
"tingbok": minor
---

Changed: publishing checks the front matter of a protocol against its meeting type, and the editor's checklist shows the same problems. A protocol whose front matter misses a required field, such as the author, can no longer be published until the field is filled in. Field values are written as YAML, so a person is a quoted handle, for example `author: "@name"`.

Upgrade: drafts of meeting types with a required field (new meeting types get a required `author`) must add that field to their front matter before they can be published. Nothing else changes.
