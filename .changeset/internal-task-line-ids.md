---
"tingbok": patch
---

Fixed: a task line with an `{internal …}` part in the middle of its text could show that part to readers without internal access once it had an ID. The line now stays internal, so the internal part stays hidden in the public version, the public page, its PDF and the REST API.
