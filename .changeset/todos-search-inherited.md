---
"tingbok": patch
---

Fixed the search for todos that began in an internal part and continue in a public one: the public search result showed the internal text, assignees, tags and due date. It now shows only what the public parts say.

Upgrade: have an administrator rebuild the search index once, so that the results already stored are written again.
