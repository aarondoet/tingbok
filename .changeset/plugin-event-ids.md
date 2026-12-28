---
"tingbok": minor
---

Added for plugin authors: an `after` handler gets the ID of its event as `event.id`, which is the same for every delivery of one event, so a plugin can do something only once. `publicText` of `builtin:todos` gives the text of a todo as the public parts of the protocols have it.
