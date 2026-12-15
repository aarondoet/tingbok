---
"tingbok": minor
---

Added an API endpoint that lists a protocol's warnings and errors and which of them are ignored. Each diagnostic gives its rule, level, location, message in the requester's language and whether a suppression ignores it, with its scope and reason. The public version lists the diagnostics of the public text; the internal version needs the internal permission.
