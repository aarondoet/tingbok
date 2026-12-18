---
"tingbok": minor
---

Added two reads to the REST API: the agenda of a protocol (`GET /api/v1/protocols/{id}/agenda`, in the public or the internal version, as for the text) and the list of its attachments (`GET /api/v1/protocols/{id}/attachments`). An internal attachment is listed only to a key or user that may read the internal text.
