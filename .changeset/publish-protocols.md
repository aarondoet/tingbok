---
"tingbok": minor
---

Added publishing. An editor of a draft protocol can now press "Publish…": a dialog lists the errors that still block publishing (with the actions to ignore them where that is allowed), the errors that are already ignored, and whether search engines may index the public page. Publishing freezes the text, stores a public PDF (and an internal PDF when the protocol has internal parts) and makes the protocol read-only for everyone. The stored PDF is what every later download serves. A publish that fails, or an instance that stops during it, leaves the protocol a draft. Managers can unpublish a protocol after a confirmation: it becomes a draft again and its stored PDFs are removed.
