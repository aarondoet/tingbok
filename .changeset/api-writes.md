---
"tingbok": minor
---

Added API writes. A system API key with the edit permission can append Markdown to the end of an agenda item (`POST /api/v1/protocols/{id}/agenda/{anchor}/append`); the text appears live in open editors and is attributed to the key, not to a person. Text that would add, remove or move an agenda item is refused, and so is a write to a published protocol. A key with the publish permission can publish a draft (`POST /api/v1/protocols/{id}/publish`), at the version it names, under the same checks as the publish dialog: errors that block publishing refuse the request. Writes need an API key; a signed-in session cannot write through the API.

Upgrade: the database migration adds the API key column to the protocol's update log and the authorship records. It runs at startup like every migration; nothing else changes for existing installations.
